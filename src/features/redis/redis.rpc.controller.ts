import { BadRequestException, Controller, NotFoundException } from '@nestjs/common';
import { EventPattern, MessagePattern, Payload } from '@nestjs/microservices';
import { z } from 'zod';
import {
  REDIS_MAX_KEYS_PER_CALL,
  REDIS_TTL_MAX_SECONDS,
  REDIS_WINDOW_MAX_SECONDS,
} from '@packages/helpers/redis-keys.policy';
import { DELETABLE_PREFIX_PATTERN, RedisService } from './redis.service';

const delByPrefixSchema = z.object({
  prefix: z
    .string({ message: 'prefix is required' })
    .regex(DELETABLE_PREFIX_PATTERN, 'prefix must be session:<uuid>: or refresh:<uuid>:'),
});

const incrSchema = z.object({
  key: z.string({ message: 'key is required' }).min(1, 'key is required').max(256),
  windowSeconds: z
    .number({ message: 'windowSeconds must be a positive integer' })
    .int('windowSeconds must be a positive integer')
    .positive('windowSeconds must be a positive integer')
    .max(REDIS_WINDOW_MAX_SECONDS, 'windowSeconds is larger than the 1-day limit'),
});

const incrSetSchema = z.object({
  counter: incrSchema.extend({ max: z.number().int().positive() }),
  entries: z
    .array(
      z.object({
        key: z.string().min(1).max(256),
        value: z.string(),
        ttlSeconds: z.number().positive().max(REDIS_TTL_MAX_SECONDS),
      }),
    )
    .min(1)
    .max(REDIS_MAX_KEYS_PER_CALL),
});

/**
 * Message-pattern mirror of `RedisController` — reached by the gateway's/`user`'s
 * `RmqProducer` over the `third_queue` RabbitMQ queue. Delegates to
 * the same, unmodified `RedisService` the HTTP controller uses; no business logic lives here.
 */
@Controller()
export class RedisRpcController {
  constructor(private readonly redisService: RedisService) {}

  @MessagePattern('redis.get')
  get(@Payload() payload: { key: string }) {
    return this.redisService.get(payload?.key);
  }

  // Existence only (never the value) — used by the gateway's session check.
  @MessagePattern('redis.exists')
  exists(@Payload() payload: { key: string }) {
    return this.redisService.exists(payload?.key);
  }

  // Remaining TTL in seconds (-1 = no expiry, -2 = missing) — used to report lockout wait time.
  @MessagePattern('redis.ttl')
  ttl(@Payload() payload: { key: string }) {
    return this.redisService.ttl(payload?.key);
  }

  // Atomic read-and-delete for single-use tokens (reset-password): only one caller gets the value.
  // Missing or already-consumed key => NotFoundException (404) instead of an empty reply.
  @MessagePattern('redis.getdel')
  async getdel(@Payload() payload?: { key: string }) {
    const value = await this.redisService.getdel(payload?.key as string);
    if (value === null) throw new NotFoundException('Redis key not found');
    return value;
  }

  /**
   * Atomic fixed-window counter (e.g. failed-login attempts per account). Replies with the count
   * after this increment; the window starts when the key is first created.
   */
  @MessagePattern('redis.incr')
  async incr(@Payload() payload: unknown) {
    const parsed = incrSchema.safeParse(payload ?? {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join('; '));
    }
    const count = await this.redisService.incrWithWindow(
      parsed.data.key,
      parsed.data.windowSeconds,
    );
    return { count };
  }

  /**
   * Rate-limited write in one message (forgot-password): counts, then stores `entries` only while
   * the count is within `counter.max`. Replies with the count, so the caller can answer 429.
   */
  @MessagePattern('redis.incrSet')
  async incrSet(@Payload() payload: unknown) {
    const parsed = incrSetSchema.safeParse(payload ?? {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join('; '));
    }
    const count = await this.redisService.incrAndSet(parsed.data.counter, parsed.data.entries);
    return { count };
  }

  // Request-reply so callers can wait for the write to land (e.g. the reset-password token must
  // exist before the email goes out). The reply must be non-undefined or the RMQ client
  // completes empty and `RmqProducer.send()` treats it as a failure.
  @MessagePattern('redis.set')
  async set(@Payload() payload: { key: string; value: string; ttlSeconds?: number }) {
    // Every key written over RPC must expire: a key without TTL lives forever, so an unsigned
    // publisher could fill Redis with non-sensitive keys (memory DoS). All callers already send one.
    if (payload?.ttlSeconds === undefined || payload?.ttlSeconds === null) {
      throw new BadRequestException('ttlSeconds is required for this key');
    }
    await this.redisService.set(payload?.key, payload?.value, payload?.ttlSeconds);
    return { ok: true };
  }

  /**
   * Bulk revoke for contract C1 (`session:{userId}:` / `refresh:{userId}:`). Scans with SCAN.
   * Replies `{ deleted }` (never empty, so `RmqProducer.send()` treats it as success).
   */
  @MessagePattern('redis.delByPrefix')
  async delByPrefix(@Payload() payload: unknown) {
    const parsed = delByPrefixSchema.safeParse(payload ?? {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join('; '));
    }
    const deleted = await this.redisService.delByPrefix(parsed.data.prefix);
    return { deleted };
  }

  @EventPattern('redis.del')
  del(@Payload() payload: { keys: string[] }) {
    if (!Array.isArray(payload?.keys) || payload.keys.some((k) => typeof k !== 'string' || !k)) {
      throw new BadRequestException('keys must be an array of non-empty strings');
    }
    if (payload.keys.length > REDIS_MAX_KEYS_PER_CALL) {
      throw new BadRequestException('too many keys in one call');
    }
    return this.redisService.del(...payload.keys);
  }
}
