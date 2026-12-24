import { ForbiddenException, type CallHandler, type ExecutionContext } from '@nestjs/common';
import { of, lastValueFrom } from 'rxjs';
import { RpcIdentityInterceptor } from '@packages/interceptor/rpc-identity.interceptor';
import { sealRpcIdentity } from '@packages/helpers/rpc-identity.helper';

const SECRET = 'test-secret';

function rpcContext(pattern: string, data: unknown): ExecutionContext {
  return {
    getType: () => 'rpc',
    switchToRpc: () => ({
      getData: () => data,
      getContext: () => ({ getPattern: () => pattern }),
    }),
  } as unknown as ExecutionContext;
}

const next = (seen: { data?: unknown }): CallHandler => ({
  handle: () => {
    seen.data = 'handled';
    return of('ok');
  },
});

describe('RpcIdentityInterceptor', () => {
  const interceptor = new RpcIdentityInterceptor([SECRET]);

  it('cho thông điệp đã niêm phong đi qua và bỏ niêm phong trước khi tới handler', async () => {
    const sealed = sealRpcIdentity({ userId: 'u1', role: 'TUTOR' }, 'class.getAll', SECRET);
    const data = { ...sealed };
    const seen: { data?: unknown } = {};
    const out = await lastValueFrom(
      interceptor.intercept(rpcContext('class.getAll', data), next(seen)),
    );
    expect(out).toBe('ok');
    expect(seen.data).toBe('handled');
    expect(data).toEqual({ userId: 'u1', role: 'TUTOR' });
  });

  it('từ chối với 403 thông điệp chưa niêm phong mà có nêu người dùng', () => {
    expect(() =>
      interceptor.intercept(rpcContext('class.delete', { userId: 'u1', role: 'ADMIN' }), next({})),
    ).toThrow(ForbiddenException);
  });

  it('cho thông điệp không có danh tính đi qua', async () => {
    await expect(
      lastValueFrom(interceptor.intercept(rpcContext('redis.get', { key: 'k' }), next({}))),
    ).resolves.toBe('ok');
  });
});
