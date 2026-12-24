import { ForbiddenException } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { requiresRpcSignature } from '@packages/helpers/redis-keys.policy';
import { signRpcMessage } from '@packages/helpers/rpc-signature.helper';
import { RpcSignatureInterceptor } from '@packages/interceptor/rpc-signature.interceptor';

const SECRET = 'test-rpc-secret';

async function run(interceptor: RpcSignatureInterceptor, pattern: string, data: unknown) {
  const ctx = {
    getType: () => 'rpc',
    switchToRpc: () => ({
      getData: () => data,
      getContext: () => ({ getPattern: () => pattern }),
    }),
  };
  return lastValueFrom(interceptor.intercept(ctx as never, { handle: () => of('handled') }));
}

describe('chính sách requiresRpcSignature', () => {
  it.each([
    ['redis.set', { key: 'reset-password-otp:u1', value: 'x', ttlSeconds: 300 }],
    ['redis.getdel', { key: 'reset-password:jti' }],
    ['redis.get', { key: 'refresh:u1:abc' }],
    ['redis.incr', { key: 'login-fail:deadbeef', windowSeconds: 900 }],
    ['redis.del', { keys: ['cache:x', 'verify-email:jti'] }],
    ['redis.del', { keys: ['ratelimit:u1:POST:/upload'] }],
    ['redis.set', { key: 'upload-rate:u1:123456', value: '9', ttlSeconds: 120 }],
    ['redis.del', { keys: ['mail-rate:otp:' + 'a'.repeat(64)] }],
    ['redis.get', { key: 'ratelimit:u1:GET:/notification/getAll' }],
    ['redis.delByPrefix', { prefix: 'session:3f2504e0-4f89-41d3-9a0c-0305e82c3301:' }],
    ['redis.get', { key: 'Login-Fail:abc' }],
  ])('%s với khoá nhạy cảm cần chữ ký', (pattern, data) => {
    expect(requiresRpcSignature(pattern, data)).toBe(true);
  });

  it('bảo vệ bộ đếm giới hạn khỏi xoá/ghi chưa ký (báo cáo F-23)', () => {
    expect(requiresRpcSignature('redis.del', { keys: ['ratelimit:a'] })).toBe(true);
    expect(requiresRpcSignature('redis.del', { keys: ['upload-rate:a'] })).toBe(true);
    expect(requiresRpcSignature('redis.del', { keys: ['mail-rate:a'] })).toBe(true);
    expect(requiresRpcSignature('redis.set', { key: 'ratelimit:a', value: '1' })).toBe(true);
    expect(requiresRpcSignature('redis.set', { key: 'upload-rate:a', value: '1' })).toBe(true);
    expect(requiresRpcSignature('redis.set', { key: 'mail-rate:a', value: '1' })).toBe(true);
  });

  it('cho gateway đọc khoá phiên mà không cần ký (get / exists / ttl)', () => {
    const key = { key: 'session:u1:s1' };
    expect(requiresRpcSignature('redis.get', key)).toBe(false);
    expect(requiresRpcSignature('redis.exists', key)).toBe(false);
    expect(requiresRpcSignature('redis.ttl', key)).toBe(false);
  });

  it('vẫn yêu cầu chữ ký khi ghi hoặc xoá khoá phiên', () => {
    expect(
      requiresRpcSignature('redis.set', { key: 'session:u1:s1', value: 'x', ttlSeconds: 9 }),
    ).toBe(true);
    expect(requiresRpcSignature('redis.delByPrefix', { prefix: 'session:u1:' })).toBe(true);
  });

  it('yêu cầu chữ ký cả với khoá ngoài danh sách nhạy cảm (allow-list, S-05)', () => {
    expect(requiresRpcSignature('redis.set', { key: 'cache:x', value: 'x' })).toBe(true);
    expect(requiresRpcSignature('redis.getdel', { key: 'cache:x' })).toBe(true);
    expect(requiresRpcSignature('redis.get', { key: 'cache:x' })).toBe(true);
    expect(requiresRpcSignature('redis.get', { key: 'session:u1:s1' })).toBe(false);
    expect(requiresRpcSignature('upload.owner', { key: 'uploads/a.jpg' })).toBe(true);
  });

  it('luôn yêu cầu chữ ký với email', () => {
    expect(requiresRpcSignature('email.test', undefined)).toBe(true);
    expect(requiresRpcSignature('email.sendPasswordResetOtp', { to: 'a@b.c' })).toBe(true);
  });

  it('để pattern upload và notification cho niêm phong danh tính xử lý', () => {
    expect(requiresRpcSignature('upload.delete', { key: 'k', role: 'ADMIN' })).toBe(false);
    expect(requiresRpcSignature('notification.create', { senderId: 'x' })).toBe(false);
  });
});

describe('RpcSignatureInterceptor', () => {
  const interceptor = new RpcSignatureInterceptor([SECRET]);
  const otpSet = { key: 'reset-password-otp:u1', value: 'v', ttlSeconds: 300 };

  it('từ chối với 403 lệnh redis.set nhạy cảm chưa ký', async () => {
    await expect(run(interceptor, 'redis.set', { ...otpSet })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('cho redis.set ký đúng đi qua và bỏ chữ ký trước khi tới handler', async () => {
    const data = signRpcMessage(otpSet, 'redis.set', SECRET);
    await expect(run(interceptor, 'redis.set', data)).resolves.toBe('handled');
    expect(data).not.toHaveProperty('rpcSig');
    expect(data).not.toHaveProperty('rpcSigTs');
  });

  it('từ chối body đã ký bị phát lại dưới pattern khác', async () => {
    const data = signRpcMessage(otpSet, 'redis.set', SECRET);
    await expect(run(interceptor, 'redis.getdel', data)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('từ chối gửi email chưa ký và chấp nhận bản đã ký', async () => {
    const mail = { to: 'a@b.c', otp: '123456' };
    await expect(
      run(interceptor, 'email.sendPasswordResetOtp', { ...mail }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const signed = signRpcMessage(mail, 'email.sendPasswordResetOtp', SECRET);
    await expect(run(interceptor, 'email.sendPasswordResetOtp', signed)).resolves.toBe('handled');
  });

  it('chỉ cho đọc phiên chưa ký đi qua', async () => {
    await expect(run(interceptor, 'redis.exists', { key: 'session:u1:s1' })).resolves.toBe(
      'handled',
    );
    await expect(run(interceptor, 'redis.get', { key: 'cache:x' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('từ chối redis.del chưa ký trên bộ đếm giới hạn (báo cáo F-23)', async () => {
    const data = { keys: ['ratelimit:u1:GET:/notification/getAll'] };
    await expect(run(interceptor, 'redis.del', { ...data })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const signed = signRpcMessage(data, 'redis.del', SECRET);
    await expect(run(interceptor, 'redis.del', signed)).resolves.toBe('handled');
  });

  it('từ chối (fail closed) khi secret rỗng', async () => {
    const closed = new RpcSignatureInterceptor(['']);
    await expect(run(closed, 'email.test', undefined)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
