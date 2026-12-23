import { BadRequestException } from '@nestjs/common';
import { RedisService } from 'src/features/redis/redis.service';
import { RedisRpcController } from 'src/features/redis/redis.rpc.controller';
import {
  REDIS_MAX_KEYS_PER_CALL,
  REDIS_TTL_MAX_SECONDS,
  REDIS_WINDOW_MAX_SECONDS,
} from '@packages/helpers/redis-keys.policy';
import { REDIS_MAX_KEY_LENGTH, REDIS_MAX_VALUE_BYTES } from 'src/features/redis/redis.service';

function makeService() {
  const client = {
    set: jest.fn().mockResolvedValue('OK'),
    get: jest.fn().mockResolvedValue(null),
    del: jest.fn().mockResolvedValue(1),
    eval: jest.fn().mockResolvedValue(1),
  };
  const svc = Object.assign(Object.create(RedisService.prototype), { client });
  return { svc: svc as RedisService, client };
}

describe('Redis caps (report F-11)', () => {
  it('rejects a TTL above 30 days and accepts the limit', async () => {
    const { svc, client } = makeService();
    await expect(svc.set('cache:x', 'v', REDIS_TTL_MAX_SECONDS + 1)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.set('cache:x', 'v', REDIS_TTL_MAX_SECONDS)).resolves.toBeUndefined();
    expect(client.set).toHaveBeenCalledTimes(1);
  });

  it('rejects a window above 1 day in incrWithWindow', async () => {
    const { svc } = makeService();
    await expect(
      svc.incrWithWindow('login-fail:k', REDIS_WINDOW_MAX_SECONDS + 1),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses incr on a key family outside the allowlist, without touching Redis (F-11)', async () => {
    const { svc, client } = makeService();
    await expect(svc.incrWithWindow('cache:x', 60)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.incrWithWindow('session:abc', 60)).rejects.toBeInstanceOf(BadRequestException);
    expect(client.eval).not.toHaveBeenCalled();
  });

  it('allows incr on the counter families the callers use', async () => {
    const { svc, client } = makeService();
    client.eval.mockResolvedValue(1);
    await expect(svc.incrWithWindow('login-fail:deadbeef', 900)).resolves.toBe(1);
    expect(client.eval).toHaveBeenCalledTimes(1);
  });

  it('allows incr on the mail-rate family used by the email RPC (report F-21)', async () => {
    const { svc, client } = makeService();
    client.eval.mockResolvedValue(1);
    await expect(svc.incrWithWindow('mail-rate:otp:' + 'a'.repeat(64), 3600)).resolves.toBe(1);
    expect(client.eval).toHaveBeenCalledTimes(1);
  });

  it('allows incr on the address-based reset/verify counters used by `user` (F-21 follow-up)', async () => {
    const { svc, client } = makeService();
    client.eval.mockResolvedValue(1);
    await expect(
      svc.incrWithWindow('reset-password-email-attempts:' + 'a'.repeat(64), 300),
    ).resolves.toBe(1);
    await expect(
      svc.incrWithWindow('reset-password-email-window:' + 'a'.repeat(64), 3600),
    ).resolves.toBe(1);
    await expect(
      svc.incrWithWindow('verify-email-resend-rate:' + 'a'.repeat(64), 3600),
    ).resolves.toBe(1);
    expect(client.eval).toHaveBeenCalledTimes(3);
  });

  describe('incrAndSet (forgot-password)', () => {
    const counter = { key: 'forgot-password-rate:a', windowSeconds: 3600, max: 10 };
    const entry = { key: 'reset-password:request:k', value: 'v', ttlSeconds: 60 };

    it('counts and writes in one script call', async () => {
      const { svc, client } = makeService();
      client.eval.mockResolvedValue(2);
      await expect(
        svc.incrAndSet(counter, [
          entry,
          { key: 'reset-password-otp:u', value: 'w', ttlSeconds: 5 },
        ]),
      ).resolves.toBe(2);
      expect(client.eval).toHaveBeenCalledTimes(1);
      expect(client.eval.mock.calls[0].slice(1)).toEqual([
        3,
        counter.key,
        entry.key,
        'reset-password-otp:u',
        3600,
        10,
        'v',
        60,
        'w',
        5,
      ]);
    });

    it('applies the same caps as incr and set', async () => {
      const { svc, client } = makeService();
      const bad: [typeof counter, (typeof entry)[]][] = [
        [{ ...counter, key: 'session:a' }, [entry]],
        [{ ...counter, max: 0 }, [entry]],
        [counter, [{ ...entry, ttlSeconds: 0 }]],
        [counter, [{ ...entry, ttlSeconds: REDIS_TTL_MAX_SECONDS + 1 }]],
        [counter, [{ ...entry, key: '' }]],
      ];
      for (const [c, e] of bad) {
        await expect(svc.incrAndSet(c, e)).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(client.eval).not.toHaveBeenCalled();
    });

    it('refuses an entry without a TTL over RPC', async () => {
      const { svc, client } = makeService();
      await expect(
        new RedisRpcController(svc).incrSet({ counter, entries: [{ key: 'a', value: 'b' }] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(client.eval).not.toHaveBeenCalled();
    });
  });

  it('caps key length and value bytes for every caller (report F-31)', async () => {
    const { svc, client } = makeService();
    const longKey = 'k'.repeat(REDIS_MAX_KEY_LENGTH + 1);

    await expect(svc.set(longKey, 'v', 60)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.get(longKey)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.del(longKey)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.incrWithWindow(longKey, 60)).rejects.toBeInstanceOf(BadRequestException);
    expect(client.set).not.toHaveBeenCalled();
    expect(client.del).not.toHaveBeenCalled();
  });

  it('accepts a value at the byte cap and rejects one byte over (report F-31)', async () => {
    const { svc, client } = makeService();
    const atCap = 'x'.repeat(REDIS_MAX_VALUE_BYTES);

    await expect(svc.set('cache:x', atCap, 60)).resolves.toBeUndefined();
    await expect(svc.set('cache:y', atCap + 'x', 60)).rejects.toBeInstanceOf(BadRequestException);
    expect(client.set).toHaveBeenCalledTimes(1);
  });

  it('rejects more than the per-call key limit in del', async () => {
    const { svc, client } = makeService();
    const keys = Array.from({ length: REDIS_MAX_KEYS_PER_CALL + 1 }, (_, i) => 'cache:' + i);
    await expect(svc.del(...keys)).rejects.toBeInstanceOf(BadRequestException);
    expect(client.del).not.toHaveBeenCalled();
  });

  it('RPC redis.del (event) refuses too many keys before touching Redis', () => {
    const redis = { del: jest.fn() };
    const rpc = new RedisRpcController(redis as unknown as RedisService);
    const keys = Array.from({ length: REDIS_MAX_KEYS_PER_CALL + 1 }, (_, i) => 'cache:' + i);
    expect(() => rpc.del({ keys })).toThrow(BadRequestException);
    expect(redis.del).not.toHaveBeenCalled();
  });
});
