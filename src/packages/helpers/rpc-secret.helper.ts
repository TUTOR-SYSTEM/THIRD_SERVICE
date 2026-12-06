/**
 * Validation for `RPC_ACTOR_SECRET` (report F-27).
 *
 * The secret is shared by gateway/user/tutor/third to seal and sign RPC messages, so a short or
 * guessable value lets any holder of the broker credentials forge an ADMIN/SYSTEM identity. There
 * is no protocol-level service identity yet (a compromised service that holds the secret can
 * impersonate the others), but at least refuse weak material at boot instead of failing later.
 */
export const MIN_RPC_ACTOR_SECRET_LENGTH = 32;

export function assertRpcActorSecret(secret: string | undefined): string {
  const value = secret?.trim();
  if (!value) {
    throw new Error('RPC_ACTOR_SECRET must be set (shared with gateway, user and tutor)');
  }
  if (value.length < MIN_RPC_ACTOR_SECRET_LENGTH) {
    throw new Error(
      `RPC_ACTOR_SECRET must be at least ${MIN_RPC_ACTOR_SECRET_LENGTH} characters (got ${value.length})`,
    );
  }
  return value;
}
