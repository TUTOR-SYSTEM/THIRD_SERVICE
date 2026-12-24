import {
  RPC_SIGNATURE_MAX_AGE_MS,
  signRpcMessage,
  stripRpcSignature,
  verifyRpcSignature,
} from '@packages/helpers/rpc-signature.helper';

const SECRET = 'test-rpc-secret';
const NOW = 1_800_000_000_000;

describe('Helper chữ ký RPC', () => {
  const payload = { key: 'reset-password-otp:u1', value: '{"hash":"x"}', ttlSeconds: 300 };

  it('xác minh được thông điệp vừa ký cho đúng pattern', () => {
    const signed = signRpcMessage(payload, 'redis.set', SECRET, NOW);
    expect(verifyRpcSignature('redis.set', signed, SECRET, NOW + 1000)).toBe(true);
  });

  it('từ chối thông điệp có payload bị đổi sau khi ký', () => {
    const signed = signRpcMessage(payload, 'redis.set', SECRET, NOW);
    expect(verifyRpcSignature('redis.set', { ...signed, value: 'forged' }, SECRET, NOW)).toBe(
      false,
    );
    expect(verifyRpcSignature('redis.set', { ...signed, ttlSeconds: 1e9 }, SECRET, NOW)).toBe(
      false,
    );
  });

  it('từ chối cùng một body đã ký nhưng gửi dưới pattern khác', () => {
    const signed = signRpcMessage(payload, 'redis.set', SECRET, NOW);
    expect(verifyRpcSignature('redis.getdel', signed, SECRET, NOW)).toBe(false);
  });

  it('từ chối thông điệp ký bằng secret khác', () => {
    const signed = signRpcMessage(payload, 'redis.set', 'other-secret', NOW);
    expect(verifyRpcSignature('redis.set', signed, SECRET, NOW)).toBe(false);
  });

  it('từ chối thông điệp đã cũ (phát lại ngoài khung thời gian cho phép)', () => {
    const signed = signRpcMessage(payload, 'redis.set', SECRET, NOW);
    expect(
      verifyRpcSignature('redis.set', signed, SECRET, NOW + RPC_SIGNATURE_MAX_AGE_MS + 1),
    ).toBe(false);
  });

  it('từ chối (fail closed) khi thiếu secret, thiếu trường hoặc không phải object', () => {
    const signed = signRpcMessage(payload, 'redis.set', SECRET, NOW);
    expect(verifyRpcSignature('redis.set', signed, undefined, NOW)).toBe(false);
    expect(verifyRpcSignature('redis.set', payload, SECRET, NOW)).toBe(false);
    expect(verifyRpcSignature('redis.set', 'redis.set', SECRET, NOW)).toBe(false);
    expect(verifyRpcSignature('redis.set', null, SECRET, NOW)).toBe(false);
  });

  it('không ký chính các trường chữ ký (thứ tự khoá không ảnh hưởng)', () => {
    const signed = signRpcMessage(payload, 'redis.set', SECRET, NOW);
    const reordered = { rpcSigTs: signed.rpcSigTs, rpcSig: signed.rpcSig, ...payload };
    expect(verifyRpcSignature('redis.set', reordered, SECRET, NOW)).toBe(true);
  });

  it('xoá các trường chữ ký ngay trên object', () => {
    const signed = signRpcMessage(payload, 'redis.set', SECRET, NOW) as Record<string, unknown>;
    stripRpcSignature(signed);
    expect(signed).not.toHaveProperty('rpcSig');
    expect(signed).not.toHaveProperty('rpcSigTs');
    expect(signed.key).toBe(payload.key);
  });

  it('từ chối ký khi không có secret hoặc payload không phải object', () => {
    expect(() => signRpcMessage(payload, 'redis.set', '')).toThrow();
    expect(() => signRpcMessage('x' as unknown as object, 'redis.set', SECRET)).toThrow(TypeError);
  });
});
