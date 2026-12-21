import { ForbiddenException } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { requiresRpcSignature } from '@packages/helpers/redis-keys.policy';
import { sealRpcIdentity } from '@packages/helpers/rpc-identity.helper';
import {
  RPC_REPLAY_TTL_SECONDS,
  rpcReplayKey,
  type RpcReplayClaim,
} from '@packages/helpers/rpc-replay.helper';
import { signRpcMessage } from '@packages/helpers/rpc-signature.helper';
import { RpcIdentityInterceptor } from '@packages/interceptor/rpc-identity.interceptor';
import { RpcSignatureInterceptor } from '@packages/interceptor/rpc-signature.interceptor';

const SECRET = 'test-rpc-secret';

function ctx(pattern: string, data: unknown) {
  return {
    getType: () => 'rpc',
    switchToRpc: () => ({
      getData: () => data,
      getContext: () => ({ getPattern: () => pattern }),
    }),
  } as never;
}

/** In-memory SET NX, like RedisService.claimOnce. */
function memoryClaim(): RpcReplayClaim & { keys: Map<string, number> } {
  const keys = new Map<string, number>();
  const claim = (key: string, ttl: number) => {
    if (keys.has(key)) return Promise.resolve(false);
    keys.set(key, ttl);
    return Promise.resolve(true);
  };
  return Object.assign(claim, { keys });
}

const handler = () => ({ handle: () => of('handled') });

describe('redis-keys policy: counters written by user need a signature', () => {
  it.each([
    'reset-password-email-attempts:abc',
    'reset-password-email-window:abc',
    'verify-email-resend-rate:abc',
    'rpc-actor-replay:abc',
    'rpc-replay:sig:abc',
  ])('%s cannot be deleted, set or counted unsigned', (key) => {
    expect(requiresRpcSignature('redis.del', { keys: [key] })).toBe(true);
    expect(requiresRpcSignature('redis.set', { key, value: '0', ttlSeconds: 60 })).toBe(true);
    expect(requiresRpcSignature('redis.incr', { key, windowSeconds: 60 })).toBe(true);
  });
});

describe('RpcSignatureInterceptor replay guard', () => {
  const message = () =>
    signRpcMessage({ keys: ['login-fail:abc'] }, 'redis.del', SECRET) as Record<string, unknown>;

  it('honours a signed message once and refuses the same signature again (403)', async () => {
    const claim = memoryClaim();
    const interceptor = new RpcSignatureInterceptor([SECRET], claim);
    const signed = message();

    await expect(
      lastValueFrom(interceptor.intercept(ctx('redis.del', { ...signed }), handler())),
    ).resolves.toBe('handled');
    await expect(
      lastValueFrom(interceptor.intercept(ctx('redis.del', { ...signed }), handler())),
    ).rejects.toThrow(new ForbiddenException('FORBIDDEN_RPC_REPLAY'));

    const [[key, ttl]] = [...claim.keys.entries()];
    expect(key).toBe(rpcReplayKey('sig', signed.rpcSig as string));
    expect(key).not.toContain(signed.rpcSig as string);
    expect(ttl).toBe(RPC_REPLAY_TTL_SECONDS);
  });

  it('does not touch the replay store for messages that need no signature', async () => {
    const claim = memoryClaim();
    const interceptor = new RpcSignatureInterceptor([SECRET], claim);
    await expect(
      lastValueFrom(interceptor.intercept(ctx('redis.get', { key: 'cache:x' }), handler())),
    ).resolves.toBe('handled');
    expect(claim.keys.size).toBe(0);
  });

  it('fails closed when the replay store is unavailable', async () => {
    const interceptor = new RpcSignatureInterceptor([SECRET], () =>
      Promise.reject(new Error('ECONNREFUSED')),
    );
    await expect(
      lastValueFrom(interceptor.intercept(ctx('redis.del', message()), handler())),
    ).rejects.toThrow('ECONNREFUSED');
  });

  it('checks the signature before claiming, so a forged message burns no marker', async () => {
    const claim = memoryClaim();
    const interceptor = new RpcSignatureInterceptor([SECRET], claim);
    const forged = { ...message(), rpcSig: 'f'.repeat(64) };
    expect(() => interceptor.intercept(ctx('redis.del', forged), handler())).toThrow(
      new ForbiddenException('FORBIDDEN_RPC_SIGNATURE'),
    );
    expect(claim.keys.size).toBe(0);
  });
});

describe('RpcIdentityInterceptor replay guard', () => {
  it('honours a sealed message once and refuses the same seal again (403)', async () => {
    const claim = memoryClaim();
    const interceptor = new RpcIdentityInterceptor([SECRET], claim);
    const sealed = sealRpcIdentity(
      { userId: 'u1', role: 'TUTOR', title: 'x' },
      'notification.create',
      SECRET,
    ) as Record<string, unknown>;

    await expect(
      lastValueFrom(interceptor.intercept(ctx('notification.create', { ...sealed }), handler())),
    ).resolves.toBe('handled');
    await expect(
      lastValueFrom(interceptor.intercept(ctx('notification.create', { ...sealed }), handler())),
    ).rejects.toThrow(new ForbiddenException('FORBIDDEN_RPC_REPLAY'));
    expect([...claim.keys.keys()]).toEqual([rpcReplayKey('id', sealed.identityBind as string)]);
  });

  it('still passes messages without identity straight through', async () => {
    const claim = memoryClaim();
    const interceptor = new RpcIdentityInterceptor([SECRET], claim);
    await expect(
      lastValueFrom(interceptor.intercept(ctx('redis.get', { key: 'x' }), handler())),
    ).resolves.toBe('handled');
    expect(claim.keys.size).toBe(0);
  });
});
