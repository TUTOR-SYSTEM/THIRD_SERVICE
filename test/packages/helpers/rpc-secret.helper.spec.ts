import {
  assertRpcActorSecret,
  MIN_RPC_ACTOR_SECRET_LENGTH,
} from '@packages/helpers/rpc-secret.helper';

describe('assertRpcActorSecret (report F-27)', () => {
  it('rejects a missing or empty secret', () => {
    expect(() => assertRpcActorSecret(undefined)).toThrow('must be set');
    expect(() => assertRpcActorSecret('')).toThrow('must be set');
    expect(() => assertRpcActorSecret('   ')).toThrow('must be set');
  });

  it(`rejects secrets shorter than ${MIN_RPC_ACTOR_SECRET_LENGTH} characters`, () => {
    expect(() => assertRpcActorSecret('a'.repeat(MIN_RPC_ACTOR_SECRET_LENGTH - 1))).toThrow(
      `at least ${MIN_RPC_ACTOR_SECRET_LENGTH} characters`,
    );
  });

  it('accepts a 32+ character secret and trims surrounding whitespace', () => {
    const secret = 'a'.repeat(MIN_RPC_ACTOR_SECRET_LENGTH);
    expect(assertRpcActorSecret(`  ${secret}  `)).toBe(secret);
    expect(assertRpcActorSecret('f'.repeat(64))).toHaveLength(64);
  });
});
