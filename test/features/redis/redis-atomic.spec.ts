import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisRpcController } from '../../../src/features/redis/redis.rpc.controller';
import { RedisService } from '../../../src/features/redis/redis.service';

const cfg = () => ({ get: jest.fn(() => undefined) }) as unknown as ConfigService;

describe('Các hàm nguyên tử của RedisService', () => {
  let service: RedisService;

  beforeEach(() => {
    // lazyConnect: no socket is opened until a command runs, and every command is mocked below.
    service = new RedisService(cfg());
  });

  afterEach(async () => {
    await service.onModuleDestroy();
  });

  it('claimRpcMessage chạy script nguyên tử với cờ giao lại, TTL và số lần tối đa', async () => {
    const spy = jest.spyOn(service.client, 'eval').mockResolvedValue('run' as never);

    await expect(service.claimRpcMessage('rpc-replay:sig:a', true, 600, 3)).resolves.toBe('run');
    expect(spy).toHaveBeenCalledWith(expect.any(String), 1, 'rpc-replay:sig:a', '1', '600', '3');
  });

  it('completeRpcMessage đánh dấu done kèm TTL', async () => {
    const spy = jest.spyOn(service.client, 'set').mockResolvedValue('OK' as never);

    await service.completeRpcMessage('rpc-replay:sig:a', 600);
    expect(spy).toHaveBeenCalledWith('rpc-replay:sig:a', 'done', 'EX', 600);
  });

  it('expireRpcMessage chỉ rút TTL, giữ nguyên giá trị marker', async () => {
    const spy = jest.spyOn(service.client, 'expire').mockResolvedValue(1);

    await service.expireRpcMessage('rpc-replay:sig:a', 900);
    expect(spy).toHaveBeenCalledWith('rpc-replay:sig:a', 900);
  });

  it('getdel dùng GETDEL để đọc và xoá trong một bước nguyên tử', async () => {
    const spy = jest.spyOn(service.client, 'getdel').mockResolvedValue('user-1');

    await expect(service.getdel('reset-password:abc')).resolves.toBe('user-1');
    expect(spy).toHaveBeenCalledWith('reset-password:abc');
  });

  it('getdel trả null với khoá không tồn tại hoặc đã bị dùng', async () => {
    jest.spyOn(service.client, 'getdel').mockResolvedValue(null);

    await expect(service.getdel('reset-password:gone')).resolves.toBeNull();
  });

  it('getdel từ chối khoá rỗng mà không chạm Redis', async () => {
    const spy = jest.spyOn(service.client, 'getdel');

    await expect(service.getdel('')).rejects.toBeInstanceOf(BadRequestException);
    expect(spy).not.toHaveBeenCalled();
  });

  it('incrWithWindow chạy một script Lua, chỉ đặt TTL khi tạo khoá lần đầu', async () => {
    const spy = jest.spyOn(service.client, 'eval').mockResolvedValue(3);

    await expect(service.incrWithWindow('login-fail:a@b.c', 900)).resolves.toBe(3);

    const [script, numKeys, key, windowSeconds] = spy.mock.calls[0];
    expect(script).toContain("redis.call('INCR'");
    expect(script).toContain('if count == 1 then');
    expect(script).toContain("redis.call('EXPIRE'");
    expect(numKeys).toBe(1);
    expect(key).toBe('login-fail:a@b.c');
    expect(windowSeconds).toBe(900);
  });

  it.each([0, -1, 1.5, Number.NaN])('incrWithWindow từ chối window %p', async (windowSeconds) => {
    const spy = jest.spyOn(service.client, 'eval');

    await expect(service.incrWithWindow('login-fail:k', windowSeconds)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('Các pattern nguyên tử của RedisRpcController', () => {
  const makeService = () =>
    ({
      getdel: jest.fn(),
      incrWithWindow: jest.fn(),
    }) as unknown as RedisService & {
      getdel: jest.Mock;
      incrWithWindow: jest.Mock;
    };

  it('redis.getdel chuyển khoá đi và trả về giá trị đã lưu', async () => {
    const service = makeService();
    service.getdel.mockResolvedValue('user-1');
    const controller = new RedisRpcController(service);

    await expect(controller.getdel({ key: 'reset-password:abc' })).resolves.toBe('user-1');
    expect(service.getdel).toHaveBeenCalledWith('reset-password:abc');
  });

  it('redis.getdel trả 404 khi khoá không tồn tại hoặc đã bị dùng', async () => {
    const service = makeService();
    service.getdel.mockResolvedValue(null);
    const controller = new RedisRpcController(service);

    await expect(controller.getdel({ key: 'reset-password:gone' })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('redis.incr trả số đếm trong một object (không bao giờ undefined)', async () => {
    const service = makeService();
    service.incrWithWindow.mockResolvedValue(2);
    const controller = new RedisRpcController(service);

    await expect(controller.incr({ key: 'login-fail:a', windowSeconds: 900 })).resolves.toEqual({
      count: 2,
    });
    expect(service.incrWithWindow).toHaveBeenCalledWith('login-fail:a', 900);
  });

  it('redis.incr từ chối khi thiếu khoá hoặc window không dương', async () => {
    const service = makeService();
    const controller = new RedisRpcController(service);

    await expect(controller.incr({ windowSeconds: 900 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(controller.incr({ key: 'login-fail:k', windowSeconds: 0 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(service.incrWithWindow).not.toHaveBeenCalled();
  });
});
