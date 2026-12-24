import { BadRequestException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { throwError, of, lastValueFrom } from 'rxjs';
import { RmqAckInterceptor } from '../../../src/packages/interceptor/rmq-ack.interceptor';

/** Regression for TRD3-06 (explicit acks) and report F-24 (4xx must not reach the DLQ). */
describe('RmqAckInterceptor (TRD3-06, F-24)', () => {
  const message = { content: Buffer.from('{}'), properties: {} };
  let channel: { ack: jest.Mock; nack: jest.Mock };

  const ctx = (type = 'rpc') =>
    ({
      getType: () => type,
      switchToRpc: () => ({
        getContext: () => ({
          getChannelRef: () => channel,
          getMessage: () => message,
          getPattern: () => 'redis.get',
        }),
      }),
    }) as never;

  beforeEach(() => {
    channel = { ack: jest.fn(), nack: jest.fn() };
  });

  it('chỉ ack thông điệp sau khi handler hoàn tất', async () => {
    const interceptor = new RmqAckInterceptor();
    const result = await lastValueFrom(
      interceptor.intercept(ctx(), { handle: () => of({ ok: true }) }),
    );

    expect(result).toEqual({ ok: true });
    expect(channel.ack).toHaveBeenCalledTimes(1);
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it('nack không đưa lại hàng đợi và ném lại lỗi khi handler thất bại bất ngờ', async () => {
    const interceptor = new RmqAckInterceptor();
    const boom = new Error('boom');

    await expect(
      lastValueFrom(interceptor.intercept(ctx(), { handle: () => throwError(() => boom) })),
    ).rejects.toBe(boom);

    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it.each([400, 401, 403, 404, 422, 429])(
    'ack lỗi client vĩnh viễn %i thay vì đẩy payload vào dead-letter (F-24)',
    async (status) => {
      const interceptor = new RmqAckInterceptor();
      const err = new HttpException('client error', status);

      await expect(
        lastValueFrom(interceptor.intercept(ctx(), { handle: () => throwError(() => err) })),
      ).rejects.toBe(err);

      expect(channel.ack).toHaveBeenCalledWith(message);
      expect(channel.nack).not.toHaveBeenCalled();
    },
  );

  it('ack BadRequestException do kiểm tra dữ liệu (không để payload bí mật vào DLQ)', async () => {
    const interceptor = new RmqAckInterceptor();
    const err = new BadRequestException('senderId must be uuid');

    await expect(
      lastValueFrom(interceptor.intercept(ctx(), { handle: () => throwError(() => err) })),
    ).rejects.toBe(err);
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it.each([500, 503])('nack lỗi server %i vào DLQ để kiểm tra', async (status) => {
    const interceptor = new RmqAckInterceptor();
    const err =
      status === 503
        ? new ServiceUnavailableException('redis down')
        : new HttpException('boom', status);

    await expect(
      lastValueFrom(interceptor.intercept(ctx(), { handle: () => throwError(() => err) })),
    ).rejects.toBe(err);

    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('không ném lỗi vào handler khi chính lệnh ack thất bại', async () => {
    channel.ack.mockImplementation(() => {
      throw new Error('channel closed');
    });
    const interceptor = new RmqAckInterceptor();

    await expect(
      lastValueFrom(interceptor.intercept(ctx(), { handle: () => of('done') })),
    ).resolves.toBe('done');
  });

  it('không đụng tới context không phải RPC', async () => {
    const interceptor = new RmqAckInterceptor();
    await lastValueFrom(interceptor.intercept(ctx('http'), { handle: () => of(1) }));
    expect(channel.ack).not.toHaveBeenCalled();
  });
});
