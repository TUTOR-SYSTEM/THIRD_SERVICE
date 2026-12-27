import { ForbiddenException } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { requiresRpcSignature } from '@packages/helpers/redis-keys.policy';
import { sealRpcIdentity } from '@packages/helpers/rpc-identity.helper';
import { rpcReplayKey, type RpcReplayGuard } from '@packages/helpers/rpc-replay.helper';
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

/** In-memory marker store, like RedisService.claimRpcMessage for first deliveries. */
function memoryClaim(): RpcReplayGuard & { keys: Map<string, string> } {
  const keys = new Map<string, string>();
  return {
    keys,
    claim: (key) => {
      if (keys.has(key)) return Promise.resolve('used');
      keys.set(key, 'p:1');
      return Promise.resolve('run');
    },
    done: (key) => {
      keys.set(key, 'done');
      return Promise.resolve();
    },
    failed: () => Promise.resolve(),
  };
}

const handler = () => ({ handle: () => of('handled') });

describe('chính sách redis-keys: bộ đếm do user ghi cần chữ ký', () => {
  it.each([
    'reset-password-email-attempts:abc',
    'reset-password-email-window:abc',
    'verify-email-resend-rate:abc',
    'rpc-actor-replay:abc',
    'rpc-replay:sig:abc',
  ])('%s không thể bị xoá, ghi hay đếm khi chưa ký', (key) => {
    expect(requiresRpcSignature('redis.del', { keys: [key] })).toBe(true);
    expect(requiresRpcSignature('redis.set', { key, value: '0', ttlSeconds: 60 })).toBe(true);
    expect(requiresRpcSignature('redis.incr', { key, windowSeconds: 60 })).toBe(true);
  });
});

describe('Chống phát lại của RpcSignatureInterceptor', () => {
  const message = () =>
    signRpcMessage({ keys: ['login-fail:abc'] }, 'redis.del', SECRET) as Record<string, unknown>;

  it('chỉ chấp nhận thông điệp đã ký một lần, từ chối (403) khi gặp lại chữ ký', async () => {
    const claim = memoryClaim();
    const interceptor = new RpcSignatureInterceptor([SECRET], claim);
    const signed = message();

    await expect(
      lastValueFrom(interceptor.intercept(ctx('redis.del', { ...signed }), handler())),
    ).resolves.toBe('handled');
    await expect(
      lastValueFrom(interceptor.intercept(ctx('redis.del', { ...signed }), handler())),
    ).rejects.toThrow(new ForbiddenException('FORBIDDEN_RPC_REPLAY'));

    const [[key, state]] = [...claim.keys.entries()];
    expect(key).toBe(rpcReplayKey('sig', signed.rpcSig as string));
    expect(key).not.toContain(signed.rpcSig as string);
    expect(state).toBe('done');
  });

  it('không đụng kho chống phát lại với thông điệp không cần chữ ký', async () => {
    const claim = memoryClaim();
    const interceptor = new RpcSignatureInterceptor([SECRET], claim);
    await expect(
      lastValueFrom(interceptor.intercept(ctx('redis.get', { key: 'session:u1:s1' }), handler())),
    ).resolves.toBe('handled');
    expect(claim.keys.size).toBe(0);
  });

  it('từ chối (fail closed) khi kho chống phát lại không sẵn sàng', async () => {
    const interceptor = new RpcSignatureInterceptor([SECRET], {
      claim: () => Promise.reject(new Error('ECONNREFUSED')),
      done: () => Promise.resolve(),
      failed: () => Promise.resolve(),
    });
    await expect(
      lastValueFrom(interceptor.intercept(ctx('redis.del', message()), handler())),
    ).rejects.toThrow('ECONNREFUSED');
  });

  it('kiểm tra chữ ký trước khi đánh dấu, để thông điệp giả không tiêu tốn marker', async () => {
    const claim = memoryClaim();
    const interceptor = new RpcSignatureInterceptor([SECRET], claim);
    const forged = { ...message(), rpcSig: 'f'.repeat(64) };
    expect(() => interceptor.intercept(ctx('redis.del', forged), handler())).toThrow(
      new ForbiddenException('FORBIDDEN_RPC_SIGNATURE'),
    );
    expect(claim.keys.size).toBe(0);
  });
});

describe('Chống phát lại của RpcIdentityInterceptor', () => {
  it('chỉ chấp nhận thông điệp niêm phong một lần, từ chối (403) khi gặp lại', async () => {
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

  it('vẫn cho thông điệp không có danh tính đi thẳng qua', async () => {
    const claim = memoryClaim();
    const interceptor = new RpcIdentityInterceptor([SECRET], claim);
    await expect(
      lastValueFrom(interceptor.intercept(ctx('redis.get', { key: 'x' }), handler())),
    ).resolves.toBe('handled');
    expect(claim.keys.size).toBe(0);
  });
});
