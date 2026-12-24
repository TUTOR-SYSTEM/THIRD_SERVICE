import {
  sealRpcIdentity,
  stripRpcIdentitySeal,
  verifyRpcIdentity,
  RPC_IDENTITY_MAX_AGE_MS,
} from '@packages/helpers/rpc-identity.helper';

const SECRET = 'test-secret';
const NOW = 1_800_000_000_000;

describe('niêm phong danh tính RPC', () => {
  const pattern = 'class.getAll';
  const sealed = (msg: Record<string, unknown>, now = NOW) =>
    sealRpcIdentity(msg, pattern, SECRET, now);

  it('chấp nhận thông điệp được niêm phong cho đúng pattern và payload', () => {
    const msg = sealed({ userId: 'u1', role: 'TUTOR', query: { page: 1 } });
    expect(verifyRpcIdentity(pattern, msg, SECRET, NOW)).toBe(true);
  });

  it('từ chối thông điệp chưa niêm phong mà có nêu người dùng', () => {
    expect(verifyRpcIdentity(pattern, { userId: 'u1', role: 'ADMIN' }, SECRET, NOW)).toBe(false);
  });

  it('từ chối role hoặc user id giả mạo trên phong bì bị bắt lại', () => {
    const msg = sealed({ userId: 'u1', role: 'TUTOR' });
    expect(verifyRpcIdentity(pattern, { ...msg, role: 'ADMIN' }, SECRET, NOW)).toBe(false);
    expect(verifyRpcIdentity(pattern, { ...msg, userId: 'admin' }, SECRET, NOW)).toBe(false);
  });

  it('từ chối payload hoặc pattern đã bị đổi', () => {
    const msg = sealed({ userId: 'u1', role: 'TUTOR', id: 'c1' });
    expect(verifyRpcIdentity(pattern, { ...msg, id: 'c2' }, SECRET, NOW)).toBe(false);
    expect(verifyRpcIdentity('class.delete', msg, SECRET, NOW)).toBe(false);
  });

  it('từ chối niêm phong đã cũ và secret sai', () => {
    const msg = sealed({ userId: 'u1', role: 'TUTOR' });
    expect(verifyRpcIdentity(pattern, msg, SECRET, NOW + RPC_IDENTITY_MAX_AGE_MS + 1)).toBe(false);
    expect(verifyRpcIdentity(pattern, msg, 'other', NOW)).toBe(false);
    expect(verifyRpcIdentity(pattern, msg, undefined, NOW)).toBe(false);
  });

  it('không niêm phong thông điệp không mang danh tính', () => {
    const plain = { key: 'cache:x' };
    expect(sealRpcIdentity(plain, 'redis.get', SECRET, NOW)).toBe(plain);
  });

  it('bỏ các trường niêm phong để handler chỉ thấy payload nghiệp vụ', () => {
    const msg = sealed({ userId: 'u1', role: 'TUTOR' });
    stripRpcIdentitySeal(msg);
    expect(msg).toEqual({ userId: 'u1', role: 'TUTOR' });
  });
});
