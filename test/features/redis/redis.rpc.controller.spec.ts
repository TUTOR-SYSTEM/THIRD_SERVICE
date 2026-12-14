import { PATTERN_METADATA } from '@nestjs/microservices/constants';
import { RedisRpcController } from 'src/features/redis/redis.rpc.controller';
import { RedisService } from 'src/features/redis/redis.service';

describe('RedisRpcController', () => {
  const redis = { get: jest.fn(), set: jest.fn(), del: jest.fn(), ttl: jest.fn() };
  const controller = new RedisRpcController(redis as unknown as RedisService);

  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['redis.get', 'get'],
    ['redis.set', 'set'],
    ['redis.del', 'del'],
    ['redis.ttl', 'ttl'],
  ])('binds %s to the %s handler', (pattern, method) => {
    expect(
      Reflect.getMetadata(
        PATTERN_METADATA,
        RedisRpcController.prototype[method as keyof RedisRpcController],
      ),
    ).toEqual([pattern]);
  });

  it('get returns the value from RedisService', async () => {
    redis.get.mockResolvedValue('v');

    await expect(controller.get({ key: 'k' })).resolves.toBe('v');
    expect(redis.get).toHaveBeenCalledWith('k');
  });

  it('ttl returns the remaining seconds from RedisService', async () => {
    redis.ttl.mockResolvedValue(42);

    await expect(controller.ttl({ key: 'k' })).resolves.toBe(42);
    expect(redis.ttl).toHaveBeenCalledWith('k');
  });

  it('set replies with a non-undefined ok marker so RmqProducer.send() does not see an empty reply', async () => {
    redis.set.mockResolvedValue(undefined);

    await expect(controller.set({ key: 'k', value: 'v', ttlSeconds: 60 })).resolves.toEqual({
      ok: true,
    });
    expect(redis.set).toHaveBeenCalledWith('k', 'v', 60);
  });

  it('set refuses any key without a ttl, so nothing written over RPC lives forever', async () => {
    await expect(controller.set({ key: 'k', value: 'v' })).rejects.toThrow(
      'ttlSeconds is required for this key',
    );
    expect(redis.set).not.toHaveBeenCalled();
  });

  it.each([
    'verify-email:abc',
    'revoked-session:u1:s1',
    'revoked-refresh:u1:s1',
    'current-password-attempts:u1',
  ])('set requires ttlSeconds for %s (report F-32)', async (key) => {
    await expect(controller.set({ key, value: 'v' })).rejects.toThrow(
      'ttlSeconds is required for this key',
    );
    await expect(controller.set({ key, value: 'v', ttlSeconds: 60 })).resolves.toEqual({
      ok: true,
    });
  });

  it('set propagates write failures instead of replying ok', async () => {
    redis.set.mockRejectedValue(new Error('READONLY'));

    await expect(controller.set({ key: 'k', value: 'v', ttlSeconds: 60 })).rejects.toThrow(
      'READONLY',
    );
  });

  it('del spreads the key list into RedisService.del', async () => {
    redis.del.mockResolvedValue(2);

    await expect(controller.del({ keys: ['a', 'b'] })).resolves.toBe(2);
    expect(redis.del).toHaveBeenCalledWith('a', 'b');
  });
});
