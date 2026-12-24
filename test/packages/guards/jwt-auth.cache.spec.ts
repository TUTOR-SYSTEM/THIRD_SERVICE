import { ExecutionContext } from '@nestjs/common';
import { JwtAuthGuard } from '@packages/guards/jwt-auth.guard';

const ID = '11111111-1111-4111-8111-111111111111';

describe('JwtAuthGuard - bộ nhớ đệm phiên hợp lệ', () => {
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => [{ id: ID, isActive: true, role: 'TUTOR' }] }),
      }),
    }),
  };
  const redis = { exists: jest.fn() };
  let sid: string;
  let guard: JwtAuthGuard;

  const context = () =>
    ({
      getHandler: () => null,
      getClass: () => null,
      switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: 'Bearer t' } }) }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    jest.useFakeTimers();
    redis.exists.mockReset().mockResolvedValue(true);
    sid = 's1';
    guard = new JwtAuthGuard(
      {
        verify: () => ({ sub: ID, email: 'a@b.c', typ: 'access', role: 'TUTOR', sid }),
      } as never,
      { get: () => 'secret' } as never,
      { getAllAndOverride: () => false } as never,
      db as never,
      redis as never,
    );
  });
  afterEach(() => jest.useRealTimers());

  it('không hỏi lại Redis khi phiên còn trong bộ đệm, hỏi lại khi đã hết hạn', async () => {
    await guard.canActivate(context());
    await guard.canActivate(context());
    expect(redis.exists).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(60 * 60 * 1000);
    await guard.canActivate(context());
    expect(redis.exists).toHaveBeenCalledTimes(2);
  });

  it('khi bộ đệm đầy thì dọn mục hết hạn, nếu vẫn đầy thì xoá sạch', async () => {
    const cache = guard['validSessions'];
    const fill = (expiresAt: number) => {
      for (let i = 0; cache.size < 10_000; i++) cache.set(`k${i}`, expiresAt);
    };

    fill(Date.now() - 1);
    await guard.canActivate(context());
    expect(cache.size).toBe(1);

    fill(Date.now() + 1_000_000);
    sid = 's2';
    await guard.canActivate(context());
    expect(cache.size).toBe(1);
  });
});
