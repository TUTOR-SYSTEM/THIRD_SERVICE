import { Logger } from '@nestjs/common';
import { connect, Options } from 'amqplib';

/**
 * Dead-letter topology for the third-service work queue (report F-14, F-24).
 *
 * A message the handler rejects is nacked with `requeue=false`. Without a dead-letter exchange
 * RabbitMQ discards it. With one, the broker routes it to the DLQ so it can be inspected.
 * Signed or sealed messages cannot be replayed from there: the replay guard refuses them (403,
 * then acked), so the sender must publish a new one.
 *
 * Retention (report F-24): a DLQ must not keep failed `email.*` payloads forever — they carry
 * one-time codes, verification tokens and (for `email.sendAccountCreated`) a plaintext password.
 * The DLQ is therefore declared with a 1-hour message TTL and a maximum length. Changing the
 * arguments of an already-declared queue would fail with PRECONDITION_FAILED, so an existing DLQ
 * without these arguments is left untouched: we only log the one-time command that recreates it
 * or the equivalent broker policy (`deadLetterRetentionPolicyCommand`).
 *
 * This helper only declares the exchange, the DLQ and their binding. It does not change
 * `third_queue`'s arguments: gateway, user and tutor declare that queue with `{ durable: true }`
 * as clients, so adding arguments would make their connections fail with PRECONDITION_FAILED.
 * The broker-side link is a policy instead (set once, see `deadLetterPolicyCommand`).
 */
export interface DeadLetterNames {
  exchange: string;
  queue: string;
  routingKey: string;
}

/** Failed messages (mail codes, tokens, credentials) expire after one hour. */
export const DLQ_MESSAGE_TTL_MS = 60 * 60 * 1000;
/** Upper bound so a broken caller cannot grow the DLQ without limit. */
export const DLQ_MAX_LENGTH = 5_000;

const logger = new Logger('RmqDeadLetter');

export function deadLetterNames(queue: string): DeadLetterNames {
  return {
    exchange: `${queue}.dlx`,
    queue: `${queue}.dlq`,
    routingKey: `${queue}.dlq`,
  };
}

/** Retention arguments declared on a fresh DLQ. */
export function deadLetterQueueArguments(): Record<string, number> {
  return { 'x-message-ttl': DLQ_MESSAGE_TTL_MS, 'x-max-length': DLQ_MAX_LENGTH };
}

/** Escapes a queue name before it is embedded in a RabbitMQ policy regex. */
function policyPattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The one-time `rabbitmqctl` command that routes rejected messages of `queue` to the DLX. */
export function deadLetterPolicyCommand(queue: string): string {
  const names = deadLetterNames(queue);
  const definition = JSON.stringify({
    'dead-letter-exchange': names.exchange,
    'dead-letter-routing-key': names.routingKey,
  });
  return `rabbitmqctl set_policy third-dlx "^${policyPattern(queue)}$" '${definition}' --apply-to queues`;
}

/**
 * The one-time `rabbitmqctl` command that adds the retention limits to an **existing** DLQ.
 * Policies apply to a queue without changing its arguments, so this is the safe migration path
 * when `assertDeadLetterTopology` reports PRECONDITION_FAILED.
 */
export function deadLetterRetentionPolicyCommand(queue: string): string {
  const names = deadLetterNames(queue);
  const definition = JSON.stringify({
    'message-ttl': DLQ_MESSAGE_TTL_MS,
    'max-length': DLQ_MAX_LENGTH,
  });
  return `rabbitmqctl set_policy third-dlq-retention "^${policyPattern(names.queue)}$" '${definition}' --apply-to queues`;
}

function isPreconditionFailed(error: unknown): boolean {
  const e = error as { code?: number; message?: string } | null;
  if (e?.code === 406) return true;
  return /PRECONDITION_FAILED|\b406\b/.test(e?.message ?? '');
}

/**
 * Declares the DLX, the DLQ and the binding. Idempotent: safe on every boot. A DLQ that already
 * exists with different arguments (declared before F-24) is not fatal: the boot continues, the
 * binding is re-created on a fresh channel, and the retention migration command is logged.
 */
export async function assertDeadLetterTopology(
  url: string | Options.Connect,
  queue: string,
): Promise<DeadLetterNames> {
  const names = deadLetterNames(queue);
  const connection = await connect(url);
  // A channel-level error (e.g. 406) is emitted as an `error` event; without a listener Node
  // would crash the process before the rejected promise is handled.
  connection.on('error', (error: unknown) => {
    logger.warn(`AMQP connection error: ${(error as Error)?.message ?? 'unknown'}`);
  });
  try {
    let channel = await connection.createChannel();
    channel.on('error', (error: unknown) => {
      logger.warn(`AMQP channel error: ${(error as Error)?.message ?? 'unknown'}`);
    });
    await channel.assertExchange(names.exchange, 'direct', { durable: true });
    try {
      await channel.assertQueue(names.queue, {
        durable: true,
        arguments: deadLetterQueueArguments(),
      });
    } catch (error) {
      if (!isPreconditionFailed(error)) {
        throw error;
      }
      logger.warn(
        `DLQ "${names.queue}" already exists with different arguments, so the 1h TTL / max-length ` +
          `were not applied. Recreate it once or apply the retention policy: ` +
          deadLetterRetentionPolicyCommand(queue),
      );
      // A failed assertQueue closes the channel; bind on a fresh one.
      try {
        await channel.close();
      } catch {
        // already closed by the broker
      }
      channel = await connection.createChannel();
      channel.on('error', (error: unknown) => {
        logger.warn(`AMQP channel error: ${(error as Error)?.message ?? 'unknown'}`);
      });
    }
    await channel.bindQueue(names.queue, names.exchange, names.routingKey);
    await channel.close();
  } finally {
    await connection.close();
  }
  return names;
}

const DLQ_BOOT_TIMEOUT_MS = 5_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`DLQ declaration timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('DLQ declaration failed'));
      },
    );
  });
}

/**
 * Boot-time variant (report F-33): a missing/slow broker must not take the HTTP API down with it.
 * The DLQ is an operational safety net, not a prerequisite for uploads/notifications, so a failure
 * is logged and the app keeps starting; the microservice listener still retries on its own.
 */
export async function assertDeadLetterTopologySafe(
  url: string | Options.Connect,
  queue: string,
  timeoutMs: number = DLQ_BOOT_TIMEOUT_MS,
): Promise<DeadLetterNames | null> {
  try {
    return await withTimeout(assertDeadLetterTopology(url, queue), timeoutMs);
  } catch (error) {
    logger.warn(
      `DLQ topology unavailable (${(error as Error)?.message ?? 'unknown'}); starting without declaring it`,
    );
    return null;
  }
}
