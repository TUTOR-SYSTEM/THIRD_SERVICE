import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { lastValueFrom, throwError } from 'rxjs';
import { RmqAckInterceptor } from '@packages/interceptor/rmq-ack.interceptor';

const run = async (pattern: string, error: Error, data: unknown = {}) => {
  const channel = { ack: jest.fn(), nack: jest.fn() };
  const context = {
    getType: () => 'rpc',
    switchToRpc: () => ({
      getData: () => data,
      getContext: () => ({
        getChannelRef: () => channel,
        getMessage: () => ({}),
        getPattern: () => pattern,
      }),
    }),
  } as never;
  await expect(
    lastValueFrom(
      new RmqAckInterceptor().intercept(context, { handle: () => throwError(() => error) }),
    ),
  ).rejects.toBe(error);
  return channel;
};

describe('Message mang bí mật không vào DLQ (S-03)', () => {
  it.each([
    ['email.sendAccountCreated', new Error('SMTP down')],
    ['email.sendPasswordResetOtp', new ServiceUnavailableException()],
    ['email.sendPasswordResetOtp', new BadRequestException()],
  ])('ack và bỏ %s khi lỗi', async (pattern, error) => {
    const channel = await run(pattern, error);
    expect(channel.ack).toHaveBeenCalledTimes(1);
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it.each(['reset-password:abc', 'session:u1:s1', 'refresh:u1'])(
    'ack và bỏ redis.set của khoá %s khi lỗi',
    async (key) => {
      const channel = await run('redis.set', new Error('redis down'), { key, value: 'v' });
      expect(channel.ack).toHaveBeenCalledTimes(1);
      expect(channel.nack).not.toHaveBeenCalled();
    },
  );

  it('redis.set của khoá thường vẫn vào DLQ', async () => {
    const channel = await run('redis.set', new Error('redis down'), { key: 'cache:x' });
    expect(channel.nack).toHaveBeenCalledTimes(1);
  });

  it('pattern khác vẫn vào DLQ khi lỗi hệ thống', async () => {
    const channel = await run('notification.create', new Error('db down'));
    expect(channel.nack).toHaveBeenCalledWith({}, false, false);
    expect(channel.ack).not.toHaveBeenCalled();
  });
});
