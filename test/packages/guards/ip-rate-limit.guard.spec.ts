import { IpRateLimitGuard } from '@packages/guards/ip-rate-limit.guard';

const context = (request: unknown) =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => null,
    getClass: () => null,
  }) as never;

const request = { ip: '10.0.0.1', method: 'GET', path: '/notifications/getAll' };

const guardWith = (result: number[]) => {
  const evalFn = jest.fn().mockResolvedValue(result);
  const guard = new IpRateLimitGuard({} as never, { client: { eval: evalFn } } as never);
  return { guard, evalFn };
};

describe('IpRateLimitGuard (S-06)', () => {
  it('đếm theo IP, không theo route hay user', async () => {
    const { guard, evalFn } = guardWith([1, 299, 300, 0]);

    await expect(guard.canActivate(context(request))).resolves.toBe(true);
    expect(evalFn.mock.calls[0].slice(2, 5)).toEqual(['ratelimit:ip:10.0.0.1', '300', '5']);
  });

  it('trả 429 khi IP hết lượt', async () => {
    const { guard } = guardWith([0, 0, 300, 1]);

    await expect(guard.canActivate(context(request))).rejects.toMatchObject({ status: 429 });
  });
});
