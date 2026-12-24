import { BadRequestException } from '@nestjs/common';
import { RedisService } from 'src/features/redis/redis.service';
import { RedisRpcController } from 'src/features/redis/redis.rpc.controller';
import {
  REDIS_MAX_KEYS_PER_CALL,
  REDIS_TTL_MAX_SECONDS,
  REDIS_WINDOW_MAX_SECONDS,
} from '@packages/helpers/redis-keys.policy';
import { REDIS_MAX_KEY_LENGTH, REDIS_MAX_VALUE_BYTES } from 'src/features/redis/redis.service';

function makeService() {
  const client = {
    set: jest.fn().mockResolvedValue('OK'),
    get: jest.fn().mockResolvedValue(null),
    del: jest.fn().mockResolvedValue(1),
    eval: jest.fn().mockResolvedValue(1),
  };
  const svc = Object.assign(Object.create(RedisService.prototype), { client });
  return { svc: svc as RedisService, client };
}

describe('Giới hạn của Redis (báo cáo F-11)', () => {
  it('từ chối TTL trên 30 ngày và chấp nhận đúng mức giới hạn', async () => {
    const { svc, client } = makeService();
    await expect(svc.set('cache:x', 'v', REDIS_TTL_MAX_SECONDS + 1)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.set('cache:x', 'v', REDIS_TTL_MAX_SECONDS)).resolves.toBeUndefined();
    expect(client.set).toHaveBeenCalledTimes(1);
  });

  it('từ chối window trên 1 ngày trong incrWithWindow', async () => {
    const { svc } = makeService();
    await expect(
      svc.incrWithWindow('login-fail:k', REDIS_WINDOW_MAX_SECONDS + 1),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('từ chối incr trên họ khoá ngoài allowlist mà không chạm Redis (F-11)', async () => {
    const { svc, client } = makeService();
    await expect(svc.incrWithWindow('cache:x', 60)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.incrWithWindow('session:abc', 60)).rejects.toBeInstanceOf(BadRequestException);
    expect(client.eval).not.toHaveBeenCalled();
  });

  it('cho phép incr trên các họ bộ đếm mà bên gọi sử dụng', async () => {
    const { svc, client } = makeService();
    client.eval.mockResolvedValue(1);
    await expect(svc.incrWithWindow('login-fail:deadbeef', 900)).resolves.toBe(1);
    expect(client.eval).toHaveBeenCalledTimes(1);
  });

  it('cho phép incr trên họ mail-rate dùng bởi email RPC (báo cáo F-21)', async () => {
    const { svc, client } = makeService();
    client.eval.mockResolvedValue(1);
    await expect(svc.incrWithWindow('mail-rate:otp:' + 'a'.repeat(64), 3600)).resolves.toBe(1);
    expect(client.eval).toHaveBeenCalledTimes(1);
  });

  it('cho phép incr trên bộ đếm reset/verify theo địa chỉ mà `user` dùng (tiếp nối F-21)', async () => {
    const { svc, client } = makeService();
    client.eval.mockResolvedValue(1);
    await expect(
      svc.incrWithWindow('reset-password-email-attempts:' + 'a'.repeat(64), 300),
    ).resolves.toBe(1);
    await expect(
      svc.incrWithWindow('reset-password-email-window:' + 'a'.repeat(64), 3600),
    ).resolves.toBe(1);
    await expect(
      svc.incrWithWindow('verify-email-resend-rate:' + 'a'.repeat(64), 3600),
    ).resolves.toBe(1);
    expect(client.eval).toHaveBeenCalledTimes(3);
  });

  it('giới hạn độ dài khoá và số byte giá trị cho mọi bên gọi (báo cáo F-31)', async () => {
    const { svc, client } = makeService();
    const longKey = 'k'.repeat(REDIS_MAX_KEY_LENGTH + 1);

    await expect(svc.set(longKey, 'v', 60)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.get(longKey)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.del(longKey)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.incrWithWindow(longKey, 60)).rejects.toBeInstanceOf(BadRequestException);
    expect(client.set).not.toHaveBeenCalled();
    expect(client.del).not.toHaveBeenCalled();
  });

  it('chấp nhận giá trị đúng giới hạn byte và từ chối khi vượt một byte (báo cáo F-31)', async () => {
    const { svc, client } = makeService();
    const atCap = 'x'.repeat(REDIS_MAX_VALUE_BYTES);

    await expect(svc.set('cache:x', atCap, 60)).resolves.toBeUndefined();
    await expect(svc.set('cache:y', atCap + 'x', 60)).rejects.toBeInstanceOf(BadRequestException);
    expect(client.set).toHaveBeenCalledTimes(1);
  });

  it('từ chối del khi vượt giới hạn số khoá mỗi lần gọi', async () => {
    const { svc, client } = makeService();
    const keys = Array.from({ length: REDIS_MAX_KEYS_PER_CALL + 1 }, (_, i) => 'cache:' + i);
    await expect(svc.del(...keys)).rejects.toBeInstanceOf(BadRequestException);
    expect(client.del).not.toHaveBeenCalled();
  });

  it('RPC redis.del (event) từ chối quá nhiều khoá trước khi chạm Redis', () => {
    const redis = { del: jest.fn() };
    const rpc = new RedisRpcController(redis as unknown as RedisService);
    const keys = Array.from({ length: REDIS_MAX_KEYS_PER_CALL + 1 }, (_, i) => 'cache:' + i);
    expect(() => rpc.del({ keys })).toThrow(BadRequestException);
    expect(redis.del).not.toHaveBeenCalled();
  });
});
