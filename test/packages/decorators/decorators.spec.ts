import type { ExecutionContext } from '@nestjs/common';
import { IS_PUBLIC_KEY, Public } from '@packages/decorators';
import { languageFactory } from '@packages/decorators/language.decorator';
import { currentUserFactory } from '@packages/decorators/user.decorator';
import { THROTTLE_KEY, Throttle } from '@packages/decorators/throttle.decorator';

const ctxWith = (request: object) =>
  ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;

describe('languageFactory', () => {
  it('trả ngôn ngữ do guard đặt', () => {
    expect(languageFactory(undefined, ctxWith({ language: 'en' }))).toBe('en');
  });

  it('dùng ngôn ngữ mặc định khi guard chưa chạy', () => {
    expect(languageFactory(undefined, ctxWith({}))).toBe('vi');
  });
});

describe('currentUserFactory', () => {
  const user = { sub: 'u1', email: 'a@b.c', typ: 'access', role: 'ADMIN' };

  it('trả toàn bộ user khi không truyền khoá', () => {
    expect(currentUserFactory(undefined, ctxWith({ user }))).toBe(user);
  });

  it('trả một claim khi có truyền khoá', () => {
    expect(currentUserFactory('role', ctxWith({ user }))).toBe('ADMIN');
  });

  it('trả undefined khi chưa có người dùng xác thực', () => {
    expect(currentUserFactory(undefined, ctxWith({}))).toBeUndefined();
    expect(currentUserFactory('sub', ctxWith({}))).toBeUndefined();
  });
});

describe('các decorator metadata', () => {
  it('@Public đặt metadata IS_PUBLIC', () => {
    const target = class {
      @Public()
      handler() {}
    };
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, target.prototype.handler)).toBe(true);
  });

  it('@Throttle lưu limit và ttl', () => {
    const target = class {
      @Throttle(5, 60)
      handler() {}
    };
    expect(Reflect.getMetadata(THROTTLE_KEY, target.prototype.handler)).toEqual({
      limit: 5,
      ttl: 60,
    });
  });
});
