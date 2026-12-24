import {
  assertRpcKeys,
  rpcSecretFor,
  rpcSecretsFor,
  MIN_RPC_KEY_LENGTH,
} from '@packages/helpers/rpc-keys.helper';

const KEY_A = 'a'.repeat(MIN_RPC_KEY_LENGTH);
const KEY_B = 'b'.repeat(MIN_RPC_KEY_LENGTH);
const LEGACY = 'l'.repeat(MIN_RPC_KEY_LENGTH);

describe('Khoá RPC theo từng cặp dịch vụ (báo cáo F-27)', () => {
  it('dùng khoá của cặp cho đối tác, khoá cũ chỉ để dự phòng', () => {
    const env = {
      RPC_KEY_GATEWAY_THIRD: KEY_A,
      RPC_KEY_TUTOR_THIRD: KEY_B,
      RPC_ACTOR_SECRET: LEGACY,
    };
    expect(rpcSecretFor('third', 'gateway', env)).toBe(KEY_A);
    expect(rpcSecretFor('third', 'tutor', env)).toBe(KEY_B);
    expect(rpcSecretFor('third', 'user', { RPC_ACTOR_SECRET: LEGACY })).toBe(LEGACY);
  });

  it('ném lỗi khi không đặt cả khoá cặp lẫn khoá cũ', () => {
    expect(() => rpcSecretFor('third', 'user', {})).toThrow('RPC_KEY_THIRD_USER must be set');
  });

  it('đưa cho bên phản hồi mọi khoá nó giữ, không gồm khoá của cặp khác', () => {
    const env = {
      RPC_KEY_GATEWAY_THIRD: KEY_A,
      RPC_KEY_TUTOR_THIRD: KEY_B,
      RPC_KEY_GATEWAY_USER: 'u'.repeat(MIN_RPC_KEY_LENGTH),
    };
    expect(rpcSecretsFor('third', env)).toEqual([KEY_A, KEY_B]);
  });

  it('kiểm tra lúc khởi động từ chối khoá bị thiếu hoặc quá ngắn', () => {
    expect(() => assertRpcKeys('third', {})).toThrow('must be set');
    expect(() => assertRpcKeys('third', { RPC_KEY_GATEWAY_THIRD: 'short' })).toThrow(
      `at least ${MIN_RPC_KEY_LENGTH} characters`,
    );
  });

  it('kiểm tra lúc khởi động chấp nhận bộ khoá cặp hợp lệ', () => {
    expect(assertRpcKeys('third', { RPC_KEY_GATEWAY_THIRD: `  ${KEY_A}  ` })).toEqual([KEY_A]);
  });
});
