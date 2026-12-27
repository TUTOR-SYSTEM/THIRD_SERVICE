import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { PATTERN_METADATA } from '@nestjs/microservices/constants';
import { IS_PUBLIC_KEY } from '@packages/decorators/public.decorator';
import { ROLES_KEY } from '@packages/decorators/roles.decorator';
import { AdminRoleGuard } from '@packages/guards';
import { RedisController } from 'src/features/redis/redis.controller';
import { RedisRpcController } from 'src/features/redis/redis.rpc.controller';
import { RedisService } from 'src/features/redis/redis.service';
import { AppController } from 'src/app.controller';

const SENSITIVE_KEYS = [
  'session:u1',
  'login-session:u1',
  'reset-password:jti-1',
  'reset-password-otp:u1',
  'reset-password-otp-attempts:u1:c1',
  'refresh:u1',
  'refresh-token:u1',
  // Throttling counters (report F-23): resetting them via HTTP would bypass rate limiting.
  'ratelimit:u1:GET:/notification/getAll',
  'upload-rate:u1:123',
  'mail-rate:otp:deadbeef',
];

describe('F-01 gia cố HTTP của RedisController', () => {
  const redis = { get: jest.fn() };
  const controller = new RedisController(redis as unknown as RedisService);
  beforeEach(() => jest.clearAllMocks());

  it('chỉ dành cho ADMIN: không @Public và được AdminRoleGuard bảo vệ', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RedisController)).toBeUndefined();
    expect(Reflect.getMetadata(GUARDS_METADATA, RedisController)).toContain(AdminRoleGuard);
    expect(Reflect.getMetadata(ROLES_KEY, RedisController)).toBeUndefined();
  });

  it.each(SENSITIVE_KEYS)('từ chối khoá nhạy cảm %s với 403 và không đọc Redis', async (key) => {
    await expect((async () => controller.get(key))()).rejects.toBeInstanceOf(ForbiddenException);
    expect(redis.get).not.toHaveBeenCalled();
  });

  it('từ chối tiền tố nhạy cảm không phân biệt hoa thường', async () => {
    await expect((async () => controller.get('SESSION:u1'))()).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('chỉ phục vụ khoá họ admin:', async () => {
    redis.get.mockResolvedValue('v');
    await expect(controller.get('admin:foo')).resolves.toBe('v');
    await expect(controller.get('cache:foo')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('redis.exists RPC', () => {
  const redis = { exists: jest.fn(), get: jest.fn() };
  const controller = new RedisRpcController(redis as unknown as RedisService);
  beforeEach(() => jest.clearAllMocks());

  it('RedisService có phương thức exists', () => {
    expect(typeof (RedisService.prototype as any).exists).toBe('function');
  });

  it('RedisService.exists trả boolean từ client.exists', async () => {
    const svc = Object.create(RedisService.prototype) as any;
    svc.client = { exists: jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0) };
    await expect(svc.exists('k')).resolves.toBe(true);
    await expect(svc.exists('k')).resolves.toBe(false);
    expect(svc.client.exists).toHaveBeenCalledWith('k');
  });

  it('gắn redis.exists vào handler trả boolean và không bao giờ trả giá trị', async () => {
    const handler = (RedisRpcController.prototype as any).exists;
    expect(handler).toBeDefined();
    expect(Reflect.getMetadata(PATTERN_METADATA, handler)).toEqual(['redis.exists']);
    redis.exists.mockResolvedValue(true);
    await expect((controller as any).exists({ key: 'session:u1' })).resolves.toBe(true);
    expect(redis.exists).toHaveBeenCalledWith('session:u1');
    expect(redis.get).not.toHaveBeenCalled();
  });

  it('giữ RPC redis.get trả giá trị cho bên gọi nội bộ (USER)', async () => {
    redis.get.mockResolvedValue('refresh-token');
    await expect(controller.get({ key: 'session:u1' })).resolves.toBe('refresh-token');
  });
});

describe('F-02/F-40 health.redis không bao giờ lộ giá trị', () => {
  function build(client: Record<string, jest.Mock>) {
    return new AppController({ getHello: jest.fn() } as any, { client } as unknown as RedisService);
  }
  const okClient = () => ({
    ping: jest.fn().mockResolvedValue('PONG'),
    info: jest.fn().mockResolvedValue('used_memory:1\r\nx:1'),
    dbsize: jest.fn().mockResolvedValue(3),
    scan: jest.fn().mockResolvedValue(['0', ['session:u1']]),
    mget: jest.fn().mockResolvedValue(['SECRET-JWT']),
    get: jest.fn().mockResolvedValue('SECRET-JWT'),
  });

  it('không gọi MGET/GET/SCAN kể cả khi fetchData:true và kết quả không chứa giá trị', async () => {
    const client = okClient();
    const res = await build(client).checkRedisHealth({ fetchData: true });
    expect(client.mget).not.toHaveBeenCalled();
    expect(client.get).not.toHaveBeenCalled();
    expect(JSON.stringify(res)).not.toContain('SECRET-JWT');
    expect(res).not.toHaveProperty('sampleKeys');
    expect(JSON.stringify(res)).not.toContain('session:u1');
  });

  it('trả "Redis unavailable" chung chung và không kèm lỗi nội bộ khi thất bại', async () => {
    const client = okClient();
    client.ping.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:6379 password=hunter2'));
    const res = (await build(client).checkRedisHealth()) as { message: string };
    expect(res.message).toBe('Redis unavailable');
    expect(JSON.stringify(res)).not.toContain('hunter2');
  });
});
