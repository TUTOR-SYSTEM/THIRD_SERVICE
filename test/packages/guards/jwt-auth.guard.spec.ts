import {
  ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '@packages/guards/jwt-auth.guard';
import { RedisService } from 'src/features/redis/redis.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';

const validPayload = { sub: USER_ID, email: 'a@b.c', typ: 'access', role: 'TUTOR', sid: 'sid-1' };

const contextWith = (headers: Record<string, string> = {}) => {
  const request: { headers: Record<string, string>; user?: unknown } = { headers };
  const ctx = {
    getHandler: () => 'handler',
    getClass: () => 'class',
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { ctx, request };
};

describe('JwtAuthGuard', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let jwt: { verify: jest.Mock };
  let config: { get: jest.Mock };
  let userRows: unknown[];
  let redis: { exists: jest.Mock };
  let guard: JwtAuthGuard;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) };
    jwt = { verify: jest.fn().mockReturnValue(validPayload) };
    config = { get: jest.fn().mockReturnValue('access-secret') };
    userRows = [{ id: USER_ID, isActive: true, role: 'TUTOR' }];
    redis = { exists: jest.fn().mockResolvedValue(true) };

    const limit = jest.fn(async () => userRows);
    const where = jest.fn(() => ({ limit }));
    const from = jest.fn(() => ({ where }));
    const db = { select: jest.fn(() => ({ from })) };

    guard = new JwtAuthGuard(
      jwt as unknown as JwtService,
      config as unknown as ConfigService,
      reflector as unknown as Reflector,
      db as never,
      redis as unknown as RedisService,
    );
  });

  it('cho route @Public() đi qua mà không đọc token', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    const { ctx } = contextWith();

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(jwt.verify).not.toHaveBeenCalled();
  });

  it('từ chối request không có header Authorization', async () => {
    await expect(guard.canActivate(contextWith().ctx)).rejects.toThrow(UnauthorizedException);
  });

  it.each(['Basic abc', 'Bearer', 'Bearer ', 'token-only'])(
    'từ chối header Authorization sai định dạng: "%s"',
    async (authorization) => {
      await expect(guard.canActivate(contextWith({ authorization }).ctx)).rejects.toThrow(
        UnauthorizedException,
      );
    },
  );

  it('từ chối token không qua được kiểm tra chữ ký hoặc hạn dùng', async () => {
    jwt.verify.mockImplementation(() => {
      throw new Error('jwt expired');
    });

    await expect(guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('xác minh bằng JWT_ACCESS_SECRET, dự phòng JWT_SECRET, ném lỗi khi thiếu cả hai', async () => {
    await guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx);
    expect(jwt.verify).toHaveBeenLastCalledWith('t', {
      secret: 'access-secret',
      algorithms: ['HS256'],
    });

    config.get.mockImplementation((key: string) => (key === 'JWT_SECRET' ? 'legacy' : undefined));
    await guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx);
    expect(jwt.verify).toHaveBeenLastCalledWith('t', { secret: 'legacy', algorithms: ['HS256'] });

    // No built-in fallback: a public constant would let anyone mint a valid ADMIN token.
    config.get.mockReturnValue(undefined);
    jwt.verify.mockClear();
    await expect(guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx)).rejects.toThrow(
      'JWT_ACCESS_SECRET',
    );
    expect(jwt.verify).not.toHaveBeenCalled();
  });

  it.each([
    ['a refresh token', { ...validPayload, typ: 'refresh' }],
    ['a payload without sub', { ...validPayload, sub: undefined }],
    ['a payload without email', { ...validPayload, email: undefined }],
    ['a non-object payload', 'string-payload'],
    ['a legacy token without sid', { ...validPayload, sid: undefined }],
    ['a token with an empty sid', { ...validPayload, sid: '' }],
  ])('từ chối %s', async (_label, payload) => {
    jwt.verify.mockReturnValue(payload);

    await expect(guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('từ chối token của người dùng không còn trong cơ sở dữ liệu', async () => {
    userRows = [];

    await expect(guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('gắn người dùng đã giải mã vào request khi thành công', async () => {
    const { ctx, request } = contextWith({ authorization: 'Bearer t' });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toEqual({
      id: USER_ID,
      email: 'a@b.c',
      typ: 'access',
      role: 'TUTOR',
      sid: 'sid-1',
    });
  });

  it('từ chối claim role không xác định thay vì hạ xuống STUDENT', async () => {
    jwt.verify.mockReturnValue({ ...validPayload, role: 'SUPERUSER' });
    const { ctx } = contextWith({ authorization: 'Bearer t' });

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('từ chối khi claim role không phải chuỗi', async () => {
    jwt.verify.mockReturnValue({ ...validPayload, role: 42 });

    await expect(guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('từ chối token có phiên không còn trong Redis (đã đăng xuất hoặc bị thu hồi)', async () => {
    redis.exists.mockResolvedValue(false);

    await expect(guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(redis.exists).toHaveBeenCalledWith(`session:${USER_ID}:sid-1`);
  });

  it('từ chối người dùng bị vô hiệu hoá dù phiên còn sống', async () => {
    userRows = [{ id: USER_ID, isActive: false }];

    await expect(guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('từ chối với 503 khi kho phiên lỗi, sau một lần thử lại', async () => {
    redis.exists.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(redis.exists).toHaveBeenCalledTimes(2);
  });

  it('chỉ cho qua (fail open) khi SESSION_CHECK_FAIL_OPEN=true', async () => {
    redis.exists.mockRejectedValue(new Error('ECONNREFUSED'));
    config.get.mockImplementation((key: string) =>
      key === 'SESSION_CHECK_FAIL_OPEN' ? 'true' : 'access-secret',
    );

    await expect(guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx)).resolves.toBe(
      true,
    );
  });

  it('lưu đệm kết quả kiểm tra phiên thành công trong vài giây', async () => {
    await guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx);
    await guard.canActivate(contextWith({ authorization: 'Bearer t' }).ctx);

    expect(redis.exists).toHaveBeenCalledTimes(1);
  });

  it('từ chối token có role không còn khớp với bản ghi người dùng', async () => {
    userRows = [{ id: USER_ID, isActive: true, role: 'STUDENT' }];
    const { ctx } = contextWith({ authorization: 'Bearer t' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });
});
