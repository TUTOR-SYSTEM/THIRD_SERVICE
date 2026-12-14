import { createHash } from 'node:crypto';
import { RPC_IDENTITY_MAX_AGE_MS } from './rpc-identity.helper';
import { RPC_SIGNATURE_MAX_AGE_MS } from './rpc-signature.helper';

/** Marks a token as used; resolves false when it was already used. */
export type RpcReplayClaim = (key: string, ttlSeconds: number) => Promise<boolean>;

/**
 * Replay guard for rpcSig and the identity seal. A captured signed message stays valid for the
 * whole freshness window (5 minutes), so without this a publisher on the queue could resend it
 * (repeat a mail, a `redis.del`, a notification). The marker lives as long as the window, after
 * which the timestamp check alone refuses the message. The key holds a hash, never the signature.
 */
export function rpcReplayKey(kind: 'sig' | 'id', token: string): string {
  return `rpc-replay:${kind}:${createHash('sha256').update(token).digest('hex')}`;
}

export const RPC_REPLAY_TTL_SECONDS = Math.ceil(
  (Math.max(RPC_SIGNATURE_MAX_AGE_MS, RPC_IDENTITY_MAX_AGE_MS) * 2) / 1000,
);
