import { rpcPeerKeys, type RpcService } from './rpc-keys.helper';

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
