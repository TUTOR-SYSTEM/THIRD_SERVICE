import { LEGACY_RPC_KEY_ENV, rpcPeerKeys, type RpcService } from './rpc-keys.helper';

/**
 * What each peer's RPC key may do on third-service (report S-04). A pattern or role that is not
 * listed is refused even when the MAC verifies. Extend this when a service starts calling a new one.
 */
const RULES: Record<
  RpcService,
  { pattern: (pattern: string) => boolean; role: (role: unknown) => boolean }
> = {
  // Forwards the user's own JWT role; only services speak as SYSTEM.
  gateway: { pattern: () => true, role: (role) => role !== 'SYSTEM' },
  user: {
    pattern: (p) => p.startsWith('email.') || p.startsWith('redis.') || p === 'notification.create',
    role: (role) => role === undefined || role === 'SYSTEM',
  },
  tutor: {
    pattern: (p) =>
      ['notification.create', 'redis.exists', 'redis.incr', 'upload.owner'].includes(p),
    role: (role) => role === undefined || ['SYSTEM', 'TUTOR', 'STUDENT'].includes(role as string),
  },
  third: { pattern: () => false, role: () => false },
};

/** True when one of the keys that verified the message may send `pattern` with `role`. */
export type RpcCallerCheck = (verified: string[], pattern: string, role: unknown) => boolean;

export function rpcCallerCheck(keys = rpcPeerKeys('third')): RpcCallerCheck {
  return (verified, pattern, role) =>
    keys.some(
      ({ peer, secret }) =>
        verified.includes(secret) && RULES[peer].pattern(pattern) && RULES[peer].role(role),
    );
}

type EnvLike = Record<string, string | undefined>;

/**
 * Peers whose key cannot tell them apart: the legacy RPC_ACTOR_SECRET (every service holds it) or a
 * pair key given the same value as another pair. For them the RULES above do not hold, since any
 * service holding that key can sign as the most privileged peer that shares it (report L1).
 */
export function peersWithSharedRpcKey(env: EnvLike = process.env): RpcService[] {
  const legacy = env[LEGACY_RPC_KEY_ENV]?.trim();
  const keys = rpcPeerKeys('third', env);
  return keys
    .filter(
      ({ peer, secret }) =>
        (legacy !== undefined && legacy !== '' && secret === legacy) ||
        keys.some((other) => other.peer !== peer && other.secret === secret),
    )
    .map(({ peer }) => peer);
}

export const ALLOW_SHARED_RPC_KEY_ENV = 'RPC_ALLOW_LEGACY_KEY';

/**
 * Boot check: in production, refuse to start while a peer still uses a shared key, unless
 * RPC_ALLOW_LEGACY_KEY=true (rollout only). Returns the warning to log, or undefined when every peer
 * has its own key.
 */
export function assertRpcCallerLimits(env: EnvLike = process.env): string | undefined {
  const peers = peersWithSharedRpcKey(env);
  if (peers.length === 0) return undefined;
  const message =
    `RPC caller limits do not hold for ${peers.join(', ')}: their key is ${LEGACY_RPC_KEY_ENV} ` +
    'or is shared with another pair. Set a distinct RPC_KEY_* for each pair and remove ' +
    `${LEGACY_RPC_KEY_ENV}.`;
  if (env.NODE_ENV === 'production' && env[ALLOW_SHARED_RPC_KEY_ENV]?.trim() !== 'true') {
    throw new Error(`${message} (${ALLOW_SHARED_RPC_KEY_ENV}=true allows it during the rollout)`);
  }
  return message;
}
