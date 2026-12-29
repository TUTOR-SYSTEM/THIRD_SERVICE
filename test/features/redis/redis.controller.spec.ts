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

    await expect(controller.get('admin:cache:1')).resolves.toBe('value');
    expect(redis.get).toHaveBeenCalledWith('admin:cache:1');
  });

  it('trả null (không phải lỗi) khi khoá không tồn tại', async () => {
    redis.get.mockResolvedValue(null);

    await expect(controller.get('admin:missing')).resolves.toBeNull();
  });

  it('truyền tiếp sự cố Redis cho bên gọi', async () => {
    redis.get.mockRejectedValue(new Error('Connection is closed.'));

    await expect(controller.get('admin:k')).rejects.toThrow('Connection is closed.');
  });

  it('exists và ttl gọi sang service', async () => {
    redis.exists.mockResolvedValue(true);
    redis.ttl.mockResolvedValue(42);

    await expect(controller.exists({ key: 'admin:cache:1' })).resolves.toBe(true);
    await expect(controller.ttl({ key: 'admin:cache:1' })).resolves.toBe(42);
  });

  it('set và del thao tác trên khoá admin: và báo kết quả', async () => {
    redis.set.mockResolvedValue(undefined);
    redis.del.mockResolvedValue(2);

    await controller.set({ key: 'admin:cache:1', value: 'v', ttlSeconds: 60 });
    expect(redis.set).toHaveBeenCalledWith('admin:cache:1', 'v', 60);
    await expect(controller.del({ keys: ['admin:cache:1', 'admin:cache:2'] })).resolves.toEqual({
      deleted: 2,
    });
  });

  it('getdel trả về giá trị, hoặc 404 khi khoá không còn', async () => {
    redis.getdel.mockResolvedValueOnce('v').mockResolvedValueOnce(null);

    await expect(controller.getdel({ key: 'admin:cache:1' })).resolves.toBe('v');
    await expect(controller.getdel({ key: 'admin:cache:1' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each([
    ['set', () => controller.set({ key: 'session:u1:s1', value: 'v', ttlSeconds: 60 })],
    ['getdel', () => controller.getdel({ key: 'reset-password:jti' })],
    ['del', () => controller.del({ keys: ['admin:cache:1', 'verify-email-resend-rate:x'] })],
    ['exists', () => controller.exists({ key: 'rpc-replay:sig:x' })],
    ['get', () => controller.get('cache:1')],
    ['set', () => controller.set({ key: 'ADMIN:x', value: 'v', ttlSeconds: 60 })],
  ])('%s từ chối khoá ngoài họ admin: với 403', async (_name, call) => {
    await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
  });

  // incr chỉ đếm họ INCR_ALLOWED_PREFIXES và delByPrefix chỉ nhận session:/refresh:, đều ngoài
  // họ admin:, nên hai route HTTP này luôn lỗi; đã gỡ. Các service vẫn dùng bản RPC.
  it('không còn route HTTP incr và delByPrefix', () => {
    expect((controller as unknown as Record<string, unknown>).incr).toBeUndefined();
    expect((controller as unknown as Record<string, unknown>).delByPrefix).toBeUndefined();
  });
});
