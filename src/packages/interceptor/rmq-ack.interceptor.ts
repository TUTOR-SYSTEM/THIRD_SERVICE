import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { RmqContext } from '@nestjs/microservices';
import { Observable, catchError, tap, throwError } from 'rxjs';
import { isSensitiveRedisKey, redisKeysOf } from '@packages/helpers/redis-keys.policy';

interface AckableChannel {
  ack(message: Record<string, unknown>): void;
  nack(message: Record<string, unknown>, allUpTo: boolean, requeue: boolean): void;
}

/**
 * Payloads carrying passwords, one-time codes, reset tokens or sessions: `email.*`, and `redis.set`
 * on a sensitive key. They are never dead-lettered, so no copy stays on the broker (report S-03).
 * A signed message cannot be replayed from the DLQ anyway.
 */
function carriesSecret(pattern: string, data: unknown): boolean {
  if (pattern.startsWith('email.')) return true;
  return pattern === 'redis.set' && redisKeysOf(pattern, data).some(isSensitiveRedisKey);
}

@Injectable()
export class RmqAckInterceptor implements NestInterceptor {
  private readonly logger = new Logger(RmqAckInterceptor.name);

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'rpc') {
      return next.handle();
    }
    const rmq = context.switchToRpc().getContext<RmqContext>();
    // amqplib channel (typed loosely by Nest); only ack/nack are used here.
    const channel = rmq.getChannelRef() as AckableChannel;
    const message = rmq.getMessage() as Record<string, unknown>;
    const pattern = rmq.getPattern();

    return next.handle().pipe(
      tap({
        complete: () => this.safe(() => channel.ack(message), 'ack', pattern),
      }),
      catchError((err: unknown) => {
        const status = this.clientErrorStatus(err);
        if (status !== undefined) {
          // Permanent rejection: never retry, never dead-letter a payload that may contain secrets.
          this.safe(() => channel.ack(message), 'ack', pattern);
          this.logger.warn(
            `Dropped message for "${pattern}" (client error ${status}): ${(err as Error)?.name ?? 'Error'}`,
          );
        } else if (carriesSecret(String(pattern), context.switchToRpc().getData?.())) {
          this.safe(() => channel.ack(message), 'ack', pattern);
          this.logger.warn(
            `Dropped failed message for "${pattern}" (not dead-lettered, carries secrets): ${(err as Error)?.name ?? 'Error'}`,
          );
        } else {
          this.safe(() => channel.nack(message, false, false), 'nack', pattern);
          this.logger.warn(
            `Rejected message for "${pattern}" sent to DLQ: ${(err as Error)?.name ?? 'Error'}`,
          );
        }
        return throwError(() => err);
      }),
    );
  }

  /** 400–499 when the caller can fix the request; `undefined` for everything else (retry/DLQ). */
  private clientErrorStatus(err: unknown): number | undefined {
    if (!(err instanceof HttpException)) return undefined;
    const status = err.getStatus();
    return status >= 400 && status < 500 ? status : undefined;
  }

  private safe(action: () => void, label: 'ack' | 'nack', pattern: string): void {
    try {
      action();
    } catch (err) {
      this.logger.error(`RMQ ${label} failed for "${pattern}": ${(err as Error).message}`);
    }
  }
}
