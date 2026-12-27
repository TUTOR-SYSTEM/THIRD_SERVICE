import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from 'src/features/redis/redis.service';
import { RedisController } from 'src/features/redis/redis.controller';
import { RedisRpcController } from 'src/features/redis/redis.rpc.controller';
import { REDIS_MAX_KEYS_PER_CALL } from '@packages/helpers/redis-keys.policy';

const client = { eval: jest.fn(), on: jest.fn(), connect: jest.fn().mockResolvedValue(undefined) };
jest.mock('ioredis', () => ({ Redis: jest.fn(() => client) }));

describe('RedisService.incrByWithWindow', () => {
  const service = new RedisService({ get: jest.fn() } as unknown as ConfigService);

  beforeEach(() => client.eval.mockReset());

  it('trả về tổng mới dưới dạng số', async () => {
    client.eval.mockResolvedValue('7');
    await expect(service.incrByWithWindow('upload-rate:u1:1', 3, 60)).resolves.toBe(7);
  });

  it.each([
    ['login-fail:u1', 60],
    ['upload-rate:u1:1', 86401],
  ])('từ chối họ khoá lạ hoặc cửa sổ quá dài: %s %s', async (key, windowSeconds) => {
    await expect(service.incrByWithWindow(key, 1, windowSeconds)).rejects.toThrow(
      BadRequestException,
    );
    expect(client.eval).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5])('từ chối amount = %s', async (amount) => {
    await expect(service.incrByWithWindow('upload-rate:u1:1', amount, 60)).rejects.toThrow(BadRequestException);
    expect(client.eval).not.toHaveBeenCalled();
  });

  it.each([0, -5, 2.5])('từ chối windowSeconds = %s', async (windowSeconds) => {
    await expect(service.incrByWithWindow('upload-rate:u1:1', 1, windowSeconds)).rejects.toThrow(
      BadRequestException,
    );
    expect(client.eval).not.toHaveBeenCalled();
  });
});

describe('Controller Redis (bổ sung)', () => {
  const service = { get: jest.fn(), del: jest.fn(), delByPrefix: jest.fn() };

  beforeEach(() => jest.clearAllMocks());

  it.each([undefined, '', 'a'.repeat(257), ['a', 'b']])(
    'HTTP GET từ chối key không hợp lệ (%#)',
    async (key) => {
      const controller = new RedisController(service as never);
      await expect(controller.get(key as never)).rejects.toThrow(BadRequestException);
      expect(service.get).not.toHaveBeenCalled();
    },
  );

  it('HTTP delByPrefix trả về số khoá đã xoá', async () => {
    service.delByPrefix.mockResolvedValue(4);
    const controller = new RedisController(service as never);

    await expect(controller.delByPrefix({ prefix: 'admin:cache:' })).resolves.toEqual({ deleted: 4 });
  });

  it('RPC delByPrefix trả về số khoá đã xoá', async () => {
    service.delByPrefix.mockResolvedValue(2);
    const controller = new RedisRpcController(service as never);

    const prefix = 'session:11111111-1111-4111-8111-111111111111:';

    await expect(controller.delByPrefix({ prefix })).resolves.toEqual({ deleted: 2 });
    expect(service.delByPrefix).toHaveBeenCalledWith(prefix);
  });

  it.each([undefined, {}, { prefix: 1 }])('RPC delByPrefix từ chối payload %j', async (payload) => {
    const controller = new RedisRpcController(service as never);
    await expect(controller.delByPrefix(payload)).rejects.toThrow(BadRequestException);
    expect(service.delByPrefix).not.toHaveBeenCalled();
  });

  it.each([undefined, { keys: 'a' }, { keys: [''] }, { keys: [1] }])(
    'RPC del từ chối payload %j',
    (payload) => {
      const controller = new RedisRpcController(service as never);
      expect(() => controller.del(payload as never)).toThrow(BadRequestException);
      expect(service.del).not.toHaveBeenCalled();
    },
  );

  it('RPC del từ chối quá nhiều khoá trong một lần gọi', () => {
    const controller = new RedisRpcController(service as never);
    const keys = Array.from({ length: REDIS_MAX_KEYS_PER_CALL + 1 }, (_, i) => `k${i}`);

    expect(() => controller.del({ keys })).toThrow('too many keys');
  });
});
