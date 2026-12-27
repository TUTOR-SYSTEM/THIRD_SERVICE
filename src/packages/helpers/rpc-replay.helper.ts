import { Logger, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { RmqContext } from '@nestjs/microservices';
import { createHash } from 'node:crypto';
import {
  Observable,
  catchError,
  concatMap,
  defer,
  finalize,
  from,
  map,
  mergeMap,
  shareReplay,
  throwError,
} from 'rxjs';

/**
 * `run`: execute the handler. `used`: this token was already honoured. `exhausted`: redelivered
 * too many times without finishing (it probably crashes the process).
 */
export type RpcClaimResult = 'run' | 'used' | 'exhausted';

/**
 * Two-state replay marker. `claim` records "processing"; `done` records success; `failed` keeps
 * "processing" but shortens its life, since a failed message is acked or dead-lettered. A message
 * the broker redelivers (the consumer died before acking) may run again until it is done.
 */
export interface RpcReplayGuard {
  claim(key: string, redelivered: boolean): Promise<RpcClaimResult>;
  done(key: string): Promise<void>;
  failed(key: string): Promise<void>;
}

/** A redelivered message is still accepted this long after it was signed. */
export const RPC_REDELIVERY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Deliveries of one unfinished message before it goes to the DLQ. */
export const RPC_MAX_ATTEMPTS = 3;
/**
 * TTL of a "processing" marker. It outlives the redelivery window, so the attempt count of a
 * message that crashes the process is not lost.
 */
export const RPC_REPLAY_TTL_SECONDS = RPC_REDELIVERY_MAX_AGE_MS / 1000 + 600;
/**
 * TTL of a settled (done or failed) marker. Every sealed message leaves one, reads included, so it
 * is short: it only has to cover the signature window (±5 minutes around the signing time).
 */
export const RPC_SETTLED_TTL_SECONDS = 15 * 60;

const logger = new Logger('RpcReplay');
/** Runs going on in this process, by key. */
const inFlight = new Map<string, Observable<unknown>>();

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

/**
 * Runs `handle` under the replay marker `key` and marks it done when it succeeds.
 *
 * A message redelivered while this process still runs it (channel lost) joins that run and gets
 * its result, so it is acked on the new channel and leaves no DLQ copy. This does not reach across
 * replicas: another replica runs it again (at-least-once).
 */
export function runOnce(
  guard: RpcReplayGuard,
  key: string,
  redelivered: boolean,
  handle: () => Observable<unknown>,
): Observable<unknown> {
  return defer(() => {
    const running = inFlight.get(key);
    if (redelivered && running) return running;

    const run: Observable<unknown> = from(guard.claim(key, redelivered)).pipe(
      mergeMap((result) => {
        if (result === 'used') throw new ForbiddenException('FORBIDDEN_RPC_REPLAY');
        // Not a 4xx, so RmqAckInterceptor dead-letters it instead of dropping it.
        if (result === 'exhausted') {
          throw new ServiceUnavailableException('RPC_ATTEMPTS_EXHAUSTED');
        }
        return handle().pipe(
          catchError((error: unknown) =>
            from(
              guard.failed(key).catch((redisError: unknown) => {
                logger.warn(
                  `Could not shorten RPC replay marker: ${(redisError as Error)?.message}`,
                );
              }),
            ).pipe(mergeMap(() => throwError(() => error))),
          ),
          concatMap((value) =>
            from(
              // The work already happened: a Redis error here must not dead-letter the message.
              guard.done(key).catch((error: unknown) => {
                logger.warn(`Could not mark RPC message as done: ${(error as Error)?.message}`);
              }),
            ).pipe(map(() => value)),
          ),
        );
      }),
      finalize(() => {
        // A refused replay must not remove the entry of the run it copied.
        if (inFlight.get(key) === run) inFlight.delete(key);
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    // Registered before the claim resolves, so an early redelivery cannot start a second run.
    if (!running) inFlight.set(key, run);
    return run;
  });
}
