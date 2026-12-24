import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '@packages/decorators/public.decorator';
import { RedisController } from 'src/features/redis/redis.controller';
import { RedisService } from 'src/features/redis/redis.service';

describe('RedisController (HTTP)', () => {
  const redis = {
    get: jest.fn(),
    exists: jest.fn(),
    ttl: jest.fn(),
    set: jest.fn(),
    getdel: jest.fn(),
    incrWithWindow: jest.fn(),
    del: jest.fn(),
    delByPrefix: jest.fn(),
  };
  const controller = new RedisController(redis as unknown as RedisService);

  beforeEach(() => jest.clearAllMocks());

  it('KHÔNG gắn @Public nên được JwtAuthGuard toàn cục bảo vệ', () => {
    const isPublic = new Reflector().get<boolean>(IS_PUBLIC_KEY, RedisController.prototype.get);
    expect(isPublic).toBeUndefined();
  });

  it('trả về giá trị đã lưu của khoá đang tồn tại', async () => {
    redis.get.mockResolvedValue('value');

    await expect(controller.get('cache:1')).resolves.toBe('value');
    expect(redis.get).toHaveBeenCalledWith('cache:1');
  });

  it('trả null (không phải lỗi) khi khoá không tồn tại', async () => {
    redis.get.mockResolvedValue(null);

    await expect(controller.get('missing')).resolves.toBeNull();
  });

  it('truyền tiếp sự cố Redis cho bên gọi', async () => {
    redis.get.mockRejectedValue(new Error('Connection is closed.'));

    await expect(controller.get('k')).rejects.toThrow('Connection is closed.');
  });

  it('exists và ttl gọi sang service', async () => {
    redis.exists.mockResolvedValue(true);
    redis.ttl.mockResolvedValue(42);

    await expect(controller.exists({ key: 'cache:1' })).resolves.toBe(true);
    await expect(controller.ttl({ key: 'cache:1' })).resolves.toBe(42);
  });

  it('set, incr và del thao tác trên khoá thường và báo kết quả', async () => {
    redis.set.mockResolvedValue(undefined);
    redis.incrWithWindow.mockResolvedValue(3);
    redis.del.mockResolvedValue(2);

    await controller.set({ key: 'cache:1', value: 'v', ttlSeconds: 60 });
    expect(redis.set).toHaveBeenCalledWith('cache:1', 'v', 60);
    await expect(controller.incr({ key: 'mail-test:1', windowSeconds: 60 })).resolves.toEqual({
      count: 3,
    });
    await expect(controller.del({ keys: ['cache:1', 'cache:2'] })).resolves.toEqual({
      deleted: 2,
    });
  });

  it('getdel trả về giá trị, hoặc 404 khi khoá không còn', async () => {
    redis.getdel.mockResolvedValueOnce('v').mockResolvedValueOnce(null);

    await expect(controller.getdel({ key: 'cache:1' })).resolves.toBe('v');
    await expect(controller.getdel({ key: 'cache:1' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ['set', () => controller.set({ key: 'session:u1:s1', value: 'v' })],
    ['getdel', () => controller.getdel({ key: 'reset-password:jti' })],
    ['incr', () => controller.incr({ key: 'login-fail:x', windowSeconds: 60 })],
    ['del', () => controller.del({ keys: ['cache:1', 'verify-email-resend-rate:x'] })],
    [
      'delByPrefix',
      () => controller.delByPrefix({ prefix: 'session:3f2504e0-4f89-41d3-9a0c-0305e82c3301:' }),
    ],
    ['exists', () => controller.exists({ key: 'rpc-replay:sig:x' })],
  ])('%s từ chối họ khoá nhạy cảm với 403', async (_name, call) => {
    await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
  });
});
