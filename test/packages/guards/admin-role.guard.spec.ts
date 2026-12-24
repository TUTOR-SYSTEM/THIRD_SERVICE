import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { AdminRoleGuard } from '@packages/guards/admin-role.guard';

const contextWith = (user?: { role: string }) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('AdminRoleGuard', () => {
  const guard = new AdminRoleGuard();

  it('cho phép người dùng ADMIN', () => {
    expect(guard.canActivate(contextWith({ role: 'ADMIN' }))).toBe(true);
  });

  it.each(['TUTOR', 'STUDENT', 'PARENT'])('từ chối người dùng %s', (role) => {
    expect(() => guard.canActivate(contextWith({ role }))).toThrow(ForbiddenException);
  });

  it('từ chối request không có người dùng đã xác thực', () => {
    expect(() => guard.canActivate(contextWith(undefined))).toThrow(ForbiddenException);
  });
});
