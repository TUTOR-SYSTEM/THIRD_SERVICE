import { ExecutionContext } from '@nestjs/common';
import { JwtAuthGuard } from '@packages/guards/jwt-auth.guard';

// F-04
describe('JwtAuthGuard (sửa sau review F-04)', () => {
  it('không bao giờ xác minh bằng secret dự phòng viết cứng khi chưa cấu hình secret', async () => {
    const verify = jest
      .fn()
      .mockReturnValue({ sub: 'u1', email: 'a@b.c', typ: 'access', role: 'ADMIN', sid: 's1' });
    const limit = jest.fn(async () => [{ id: 'u1', isActive: true }]);
    const db = { select: () => ({ from: () => ({ where: () => ({ limit }) }) }) };
    const guard = new JwtAuthGuard(
      { verify } as any,
      { get: jest.fn().mockReturnValue(undefined) } as any,
      { getAllAndOverride: jest.fn().mockReturnValue(false) } as any,
      db as any,
      { exists: jest.fn().mockResolvedValue(true) } as any,
    );
    const request = { headers: { authorization: 'Bearer tok' } };
    const ctx = {
      getHandler: () => 'h',
      getClass: () => 'c',
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(ctx)).rejects.toBeDefined();
    for (const call of verify.mock.calls) {
      expect(call[1].secret).not.toMatch(/dev-insecure/);
    }
  });
});
