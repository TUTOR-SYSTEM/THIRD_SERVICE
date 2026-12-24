import { Logger, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { RmqContext } from '@nestjs/microservices';
import { createHash } from 'node:crypto';
import { Observable, concatMap, defer, finalize, from, map, mergeMap } from 'rxjs';

/**
 * `run`: execute the handler. `used`: this token was already honoured. `exhausted`: redelivered
 * too many times without finishing (it probably crashes the process).
 */
export type RpcClaimResult = 'run' | 'used' | 'exhausted';

/**
 * Two-state replay marker. `claim` records "processing"; `done` records success. A message the
 * broker redelivers (the consumer died before acking) may run again until it is done.
 */
export interface RpcReplayGuard {
  claim(key: string, redelivered: boolean): Promise<RpcClaimResult>;
  done(key: string): Promise<void>;
}

/** A redelivered message is still accepted this long after it was signed. */
export const RPC_REDELIVERY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Deliveries of one unfinished message before it goes to the DLQ. */
export const RPC_MAX_ATTEMPTS = 3;
/** Markers must outlive the redelivery window, or a finished message could run again. */
export const RPC_REPLAY_TTL_SECONDS = RPC_REDELIVERY_MAX_AGE_MS / 1000 + 600;

const logger = new Logger('RpcReplay');
/** Keys whose handler is running in this process. */
const inFlight = new Set<string>();

/**
 * Replay guard for rpcSig and the identity seal. A captured signed message stays valid for the
 * whole freshness window (5 minutes), so without this a publisher on the queue could resend it
 * (repeat a mail, a `redis.del`, a notification). The key holds a hash, never the signature.
 */
export function rpcReplayKey(kind: 'sig' | 'id', token: string): string {
  return `rpc-replay:${kind}:${createHash('sha256').update(token).digest('hex')}`;
}

/** The broker's own flag: a publisher cannot set it. */
export function isRedelivered(context: RmqContext): boolean {
  const message = context.getMessage?.() as { fields?: { redelivered?: boolean } } | undefined;
  return message?.fields?.redelivered === true;
}

/**
 * The clock to check a signature timestamp against. A redelivery inside
 * RPC_REDELIVERY_MAX_AGE_MS is judged at its signing time, so a late one is not refused as
 * expired; the MAC is still verified.
 */
export function rpcVerificationTime(signedAt: unknown, redelivered: boolean): number {
  const now = Date.now();
  if (!redelivered || typeof signedAt !== 'number') return now;
  const age = now - signedAt;
  return age >= 0 && age <= RPC_REDELIVERY_MAX_AGE_MS ? signedAt : now;
}

/** Runs `handle` under the replay marker `key` and marks it done when it succeeds. */
export function runOnce(
  guard: RpcReplayGuard,
  key: string,
  redelivered: boolean,
  handle: () => Observable<unknown>,
): Observable<unknown> {
  return defer(() => {
    // Redelivered while the first run is still going (channel lost, process alive).
    if (redelivered && inFlight.has(key)) {
      throw new ServiceUnavailableException('RPC_STILL_PROCESSING');
    }
    return from(guard.claim(key, redelivered));
  }).pipe(
    mergeMap((result) => {
      if (result === 'used') throw new ForbiddenException('FORBIDDEN_RPC_REPLAY');
      // Not a 4xx, so RmqAckInterceptor dead-letters it instead of dropping it.
      if (result === 'exhausted') {
        throw new ServiceUnavailableException('RPC_ATTEMPTS_EXHAUSTED');
      }
      inFlight.add(key);
      return handle().pipe(
        concatMap((value) =>
          from(
            // The work already happened: a Redis error here must not dead-letter the message.
            guard.done(key).catch((error: unknown) => {
              logger.warn(`Could not mark RPC message as done: ${(error as Error)?.message}`);
            }),
          ).pipe(map(() => value)),
        ),
        finalize(() => inFlight.delete(key)),
      );
    }),
  );
}
