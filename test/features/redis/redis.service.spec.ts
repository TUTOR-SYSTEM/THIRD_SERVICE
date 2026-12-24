import { BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from 'src/features/redis/redis.service';

type Listeners = Record<string, (...args: unknown[]) => void>;

const ioredisState = {
  instances: [] as Array<{
    args: unknown[];
    status: string;
    on: jest.Mock;
    connect: jest.Mock;
    get: jest.Mock;
    set: jest.Mock;
    del: jest.Mock;
    quit: jest.Mock;
    disconnect: jest.Mock;
    listeners: Listeners;
  }>,
};

jest.mock('ioredis', () => ({
  Redis: jest.fn().mockImplementation((...args: unknown[]) => {
    const listeners: Listeners = {};
    const instance = {
      args,
      status: 'wait',
      listeners,
      on: jest.fn((event: string, cb: (...a: unknown[]) => void) => {
        listeners[event] = cb;
        return instance;
      }),
      connect: jest.fn().mockResolvedValue(undefined),
      get: jest.fn(),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(2),
      ttl: jest.fn(),
      quit: jest.fn().mockResolvedValue('OK'),
      disconnect: jest.fn(),
    };
    ioredisState.instances.push(instance);
    return instance;
  }),
}));

const makeConfig = (values: Record<string, string | undefined>) =>
  ({
    get: jest.fn((key: string) => values[key]),
  }) as unknown as ConfigService;

const lastClient = () => ioredisState.instances[ioredisState.instances.length - 1];

describe('RedisService', () => {
  beforeEach(() => {
    ioredisState.instances.length = 0;
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('thiết lập kết nối', () => {
    it('dùng REDIS_URL khi có và gắn nhãn log là REDIS_URL', () => {
      new RedisService(makeConfig({ REDIS_URL: '  redis://cache:6379/0  ' }));

      const client = lastClient();
      expect(client.args[0]).toBe('redis://cache:6379/0');
      expect(client.args[1]).toMatchObject({ lazyConnect: true, maxRetriesPerRequest: 3 });
    });

    it('quay về host/port/password khi REDIS_URL trống', () => {
      new RedisService(
        makeConfig({
          REDIS_URL: '   ',
          REDIS_HOST: 'redis.internal',
          REDIS_PORT: '6399',
          REDIS_PASSWORD: 'pw',
        }),
      );

      expect(lastClient().args[0]).toMatchObject({
        host: 'redis.internal',
        port: 6399,
        password: 'pw',
      });
    });

    it('mặc định localhost:6379 không mật khẩu khi chưa cấu hình gì', () => {
      new RedisService(makeConfig({}));

      expect(lastClient().args[0]).toMatchObject({
        host: 'localhost',
        port: 6379,
        password: undefined,
      });
    });

    it('dùng cổng 6379 khi REDIS_PORT không phải số', () => {
      new RedisService(makeConfig({ REDIS_PORT: 'abc' }));

      expect(lastClient().args[0]).toMatchObject({ port: 6379 });
    });

    it('ghi cảnh báo kèm endpoint khi lỗi kết nối và ghi log khi connect/ready', () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      new RedisService(makeConfig({ REDIS_HOST: 'h', REDIS_PORT: '1' }));
      const client = lastClient();

      client.listeners.error(new Error('ECONNREFUSED'));
      client.listeners.connect();
      client.listeners.ready();

      expect(String(warn.mock.calls[0][0])).toContain('ECONNREFUSED');
      expect(String(warn.mock.calls[0][0])).toContain('h:1');
      expect(String(log.mock.calls[0][0])).toContain('connected');
      expect(String(log.mock.calls[1][0])).toContain('ready');
    });
  });

  describe('onModuleInit', () => {
    it('chủ động kết nối khi client còn ở trạng thái wait', async () => {
      const service = new RedisService(makeConfig({}));

      await service.onModuleInit();

      expect(lastClient().connect).toHaveBeenCalledTimes(1);
    });

    it('không làm gì khi client đang kết nối hoặc đã kết nối (vòng đời Nest gọi hai lần)', async () => {
      const service = new RedisService(makeConfig({}));
      lastClient().status = 'ready';

      await service.onModuleInit();

      expect(lastClient().connect).not.toHaveBeenCalled();
    });

    it('không ném lỗi khi lần kết nối đầu thất bại; ioredis tiếp tục thử lại ở nền', async () => {
      const service = new RedisService(makeConfig({ REDIS_HOST: 'down' }));
      lastClient().connect.mockRejectedValue(new Error('connect ETIMEDOUT'));

      await expect(service.onModuleInit()).resolves.toBeUndefined();
    });
  });

  describe('các lệnh', () => {
    it('get trả chuỗi đã lưu hoặc null khi không có khoá', async () => {
      const service = new RedisService(makeConfig({}));
      lastClient().get.mockResolvedValueOnce('v1').mockResolvedValueOnce(null);

      await expect(service.get('k')).resolves.toBe('v1');
      await expect(service.get('missing')).resolves.toBeNull();
      expect(lastClient().get).toHaveBeenCalledWith('k');
    });

    it('ttl trả số giây còn lại và giữ nguyên các giá trị đặc biệt', async () => {
      const service = new RedisService(makeConfig({}));
      lastClient()
        .ttl.mockResolvedValueOnce(42)
        .mockResolvedValueOnce(-1)
        .mockResolvedValueOnce(-2);

      await expect(service.ttl('k')).resolves.toBe(42);
      await expect(service.ttl('no-expiry')).resolves.toBe(-1);
      await expect(service.ttl('missing')).resolves.toBe(-2);
      expect(lastClient().ttl).toHaveBeenCalledWith('k');
    });

    it('ttl từ chối khoá rỗng', async () => {
      const service = new RedisService(makeConfig({}));

      await expect(service.ttl('')).rejects.toBeInstanceOf(BadRequestException);
      expect(lastClient().ttl).not.toHaveBeenCalled();
    });

    it('set dùng EX khi ttlSeconds là số dương', async () => {
      const service = new RedisService(makeConfig({}));

      await service.set('token', 'abc', 300);

      expect(lastClient().set).toHaveBeenCalledWith('token', 'abc', 'EX', 300);
    });

    it('set chỉ bỏ hạn dùng khi không truyền ttlSeconds', async () => {
      const service = new RedisService(makeConfig({}));

      await service.set('k', 'v', undefined);

      expect(lastClient().set).toHaveBeenCalledWith('k', 'v');
    });

    // A bad TTL used to silently store a key that never expires (session / reset tokens).
    it.each([
      ['zero', 0],
      ['negative', -5],
      ['a numeric string', '300' as unknown as number],
      ['NaN', NaN],
    ])('set từ chối ttlSeconds khi là %s', async (_label, ttl) => {
      const service = new RedisService(makeConfig({}));

      await expect(service.set('k', 'v', ttl)).rejects.toBeInstanceOf(BadRequestException);
      expect(lastClient().set).not.toHaveBeenCalled();
    });

    it('set từ chối giá trị không phải chuỗi và khoá rỗng', async () => {
      const service = new RedisService(makeConfig({}));

      await expect(service.set('k', { a: 1 } as never)).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.set('', 'v')).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.get('')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('del trả 0 mà không chạm Redis khi không có khoá', async () => {
      const service = new RedisService(makeConfig({}));

      await expect(service.del()).resolves.toBe(0);
      expect(lastClient().del).not.toHaveBeenCalled();
    });

    it('del chuyển mọi khoá đi và trả số khoá đã xoá', async () => {
      const service = new RedisService(makeConfig({}));

      await expect(service.del('a', 'b')).resolves.toBe(2);
      expect(lastClient().del).toHaveBeenCalledWith('a', 'b');
    });
  });

  describe('onModuleDestroy', () => {
    it('thoát êm', async () => {
      const service = new RedisService(makeConfig({}));

      await service.onModuleDestroy();

      expect(lastClient().quit).toHaveBeenCalledTimes(1);
      expect(lastClient().disconnect).not.toHaveBeenCalled();
    });

    it('chuyển sang disconnect khi quit bị reject', async () => {
      const service = new RedisService(makeConfig({}));
      lastClient().quit.mockRejectedValue(new Error('closed'));

      await service.onModuleDestroy();

      expect(lastClient().disconnect).toHaveBeenCalledTimes(1);
    });
  });
});
