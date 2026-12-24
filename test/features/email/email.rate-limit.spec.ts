import { HttpException, HttpStatus } from '@nestjs/common';
import { EmailRpcController } from 'src/features/email/email.rpc.controller';
import { EmailService } from 'src/features/email/email.service';
import { RedisService } from 'src/features/redis/redis.service';

const VALID_TOKEN = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('Giới hạn tần suất theo người nhận của EmailRpcController (báo cáo F-07)', () => {
  it('từ chối email mã đặt lại thứ 6 tới cùng một địa chỉ trong một giờ', async () => {
    const emailService = { sendPasswordResetOtpMail: jest.fn().mockResolvedValue({ id: 'm' }) };
    const redis = { incrWithWindow: jest.fn() };
    const rpc = new EmailRpcController(
      emailService as unknown as EmailService,
      redis as unknown as RedisService,
    );
    const body = { to: 'Victim@Example.com', otp: '123456' };

    redis.incrWithWindow.mockResolvedValueOnce(5);
    await expect(rpc.sendPasswordResetOtp(body as never)).resolves.toEqual({ id: 'm' });

    redis.incrWithWindow.mockResolvedValueOnce(6);
    const err = await rpc.sendPasswordResetOtp(body as never).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(emailService.sendPasswordResetOtpMail).toHaveBeenCalledTimes(1);
  });

  it('đếm theo mã băm của địa chỉ viết thường, không dùng chính địa chỉ', async () => {
    const redis = { incrWithWindow: jest.fn().mockResolvedValue(1) };
    const rpc = new EmailRpcController(
      { sendVerifyEmail: jest.fn().mockResolvedValue({}) } as unknown as EmailService,
      redis as unknown as RedisService,
    );
    await rpc.sendVerifyEmail({ to: 'A@B.dev', verifyToken: VALID_TOKEN } as never);
    const [key, windowSeconds] = redis.incrWithWindow.mock.calls[0];
    expect(key).toMatch(/^mail-rate:verify:[0-9a-f]{64}$/);
    expect(key).not.toContain('b.dev');
    expect(windowSeconds).toBe(3600);
  });

  it('gửi thư rồi từ chối lần thứ 6, qua allowlist thật của RedisService (báo cáo F-21)', async () => {
    // Regression for F-21: the mock-based tests above never reach the INCR allowlist. Here the
    // real RedisService runs and only its Redis client is faked, with a per-key counter.
    const counts = new Map<string, number>();
    const client = {
      eval: jest.fn(async (_script: string, _n: number, key: string) => {
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        return next;
      }),
    };
    const redis = Object.assign(Object.create(RedisService.prototype), { client }) as RedisService;
    const emailService = { sendPasswordResetOtpMail: jest.fn().mockResolvedValue({ id: 'm' }) };
    const rpc = new EmailRpcController(emailService as unknown as EmailService, redis);
    const body = { to: 'Victim@Example.com', otp: '123456' };

    for (let i = 0; i < 5; i++) {
      await expect(rpc.sendPasswordResetOtp(body as never)).resolves.toEqual({ id: 'm' });
    }
    const err = await rpc.sendPasswordResetOtp(body as never).catch((e) => e);
    expect((err as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(emailService.sendPasswordResetOtpMail).toHaveBeenCalledTimes(5);
    expect(client.eval).toHaveBeenCalledTimes(6);
  });

  it('không có Redis (khi nối dây trong unit test) thì không áp giới hạn', async () => {
    const emailService = { sendVerifyEmail: jest.fn().mockResolvedValue({ id: 'v' }) };
    const rpc = new EmailRpcController(emailService as unknown as EmailService);
    await expect(
      rpc.sendVerifyEmail({ to: 'a@b.dev', verifyToken: VALID_TOKEN } as never),
    ).resolves.toEqual({ id: 'v' });
  });
});
