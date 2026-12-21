import {
  assertRpcKeys,
  rpcSecretFor,
  rpcSecretsFor,
  MIN_RPC_KEY_LENGTH,
} from '@packages/helpers/rpc-keys.helper';

const KEY_A = 'a'.repeat(MIN_RPC_KEY_LENGTH);
const KEY_B = 'b'.repeat(MIN_RPC_KEY_LENGTH);
const LEGACY = 'l'.repeat(MIN_RPC_KEY_LENGTH);

describe('per-pair RPC keys (report F-27)', () => {
  it('uses the pair key for the peer and the legacy key only as fallback', () => {
    const env = {
      RPC_KEY_GATEWAY_THIRD: KEY_A,
      RPC_KEY_TUTOR_THIRD: KEY_B,
      RPC_ACTOR_SECRET: LEGACY,
    };
    expect(rpcSecretFor('third', 'gateway', env)).toBe(KEY_A);
    expect(rpcSecretFor('third', 'tutor', env)).toBe(KEY_B);
    expect(rpcSecretFor('third', 'user', { RPC_ACTOR_SECRET: LEGACY })).toBe(LEGACY);
  });

  it('throws when neither the pair key nor the legacy key is set', () => {
    expect(() => rpcSecretFor('third', 'user', {})).toThrow('RPC_KEY_THIRD_USER must be set');
  });

  it('gives a responder every key it holds, without the keys of other pairs', () => {
    const env = {
      RPC_KEY_GATEWAY_THIRD: KEY_A,
      RPC_KEY_TUTOR_THIRD: KEY_B,
      RPC_KEY_GATEWAY_USER: 'u'.repeat(MIN_RPC_KEY_LENGTH),
    };
    expect(rpcSecretsFor('third', env)).toEqual([KEY_A, KEY_B]);
  });

  it('boot check refuses missing or short keys', () => {
    expect(() => assertRpcKeys('third', {})).toThrow('must be set');
    expect(() => assertRpcKeys('third', { RPC_KEY_GATEWAY_THIRD: 'short' })).toThrow(
      `at least ${MIN_RPC_KEY_LENGTH} characters`,
    );
  });

  it('boot check accepts a set of valid pair keys', () => {
    expect(assertRpcKeys('third', { RPC_KEY_GATEWAY_THIRD: `  ${KEY_A}  ` })).toEqual([KEY_A]);
  });
});
