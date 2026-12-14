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

  it('is NOT marked @Public, so the global JwtAuthGuard protects it', () => {
    const isPublic = new Reflector().get<boolean>(IS_PUBLIC_KEY, RedisController.prototype.get);
    expect(isPublic).toBeUndefined();
  });

  it('returns the stored value for an existing key', async () => {
    redis.get.mockResolvedValue('value');

    await expect(controller.get('cache:1')).resolves.toBe('value');
    expect(redis.get).toHaveBeenCalledWith('cache:1');
  });

  it('returns null (not an error) for a missing key', async () => {
    redis.get.mockResolvedValue(null);

    await expect(controller.get('missing')).resolves.toBeNull();
  });

  it('propagates Redis outages to the caller', async () => {
    redis.get.mockRejectedValue(new Error('Connection is closed.'));

    await expect(controller.get('k')).rejects.toThrow('Connection is closed.');
  });

  it('exists and ttl delegate to the service', async () => {
    redis.exists.mockResolvedValue(true);
    redis.ttl.mockResolvedValue(42);

    await expect(controller.exists({ key: 'cache:1' })).resolves.toBe(true);
    await expect(controller.ttl({ key: 'cache:1' })).resolves.toBe(42);
  });

  it('set, incr and del act on ordinary keys and report the result', async () => {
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

  it('getdel returns the value, or 404 when the key is gone', async () => {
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
  ])('%s refuses sensitive key families with 403', async (_name, call) => {
    await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
  });
});
