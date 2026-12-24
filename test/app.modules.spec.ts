import 'reflect-metadata';
import { APP_GUARD } from '@nestjs/core';
import { AppModule } from 'src/app.module';
import { AppController } from 'src/app.controller';
import { EmailModule } from 'src/features/email/email.module';
import { NotificationModule } from 'src/features/notification/notification.module';
import { RedisModule } from 'src/features/redis/redis.module';
import { UploadModule } from 'src/features/uploads/upload.module';
import { DatabaseModule } from 'src/database/database.module';
import { JwtAuthGuard, LanguageGuard, TokenBucketGuard, IpRateLimitGuard } from '@packages/guards';

jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

const meta = (key: string, target: object) => (Reflect.getMetadata(key, target) ?? []) as unknown[];

describe('Khai báo module', () => {
  it('AppModule đăng ký đủ các module tính năng', () => {
    expect(meta('imports', AppModule)).toEqual(
      expect.arrayContaining([
        DatabaseModule,
        EmailModule,
        RedisModule,
        NotificationModule,
        UploadModule,
      ]),
    );
  });

  it('AppModule gắn guard toàn cục đúng thứ tự: IP, JWT, ngôn ngữ, giới hạn tần suất', () => {
    const guards = (meta('providers', AppModule) as { provide?: unknown; useClass?: unknown }[])
      .filter((p) => p.provide === APP_GUARD)
      .map((p) => p.useClass);

    expect(guards).toEqual([IpRateLimitGuard, JwtAuthGuard, LanguageGuard, TokenBucketGuard]);
  });

  it.each([
    ['EmailModule', EmailModule],
    ['NotificationModule', NotificationModule],
    ['RedisModule', RedisModule],
    ['UploadModule', UploadModule],
  ])('%s khai báo controller và export service', (_name, mod) => {
    expect(meta('controllers', mod).length).toBeGreaterThanOrEqual(2);
    expect(meta('exports', mod)).toHaveLength(1);
  });

  describe('health.redis', () => {
    const appService = { getHello: jest.fn(() => 'Hello World!') };

    it('trả về healthy khi Redis phản hồi PING', async () => {
      const redis = { client: { ping: jest.fn().mockResolvedValue('PONG') } };
      const controller = new AppController(appService as never, redis as never);

      await expect(controller.checkRedisHealth()).resolves.toMatchObject({
        status: 'healthy',
        ping: 'PONG',
      });
    });

    it('trả về unhealthy và không lộ chi tiết lỗi khi Redis hỏng', async () => {
      const redis = { client: { ping: jest.fn().mockRejectedValue(new Error('10.0.0.5')) } };
      const controller = new AppController(appService as never, redis as never);
      jest.spyOn(controller['logger'], 'error').mockImplementation(() => undefined);

      const result = await controller.checkRedisHealth();

      expect(result).toMatchObject({ status: 'unhealthy', connection: 'failed' });
      expect(JSON.stringify(result)).not.toContain('10.0.0.5');
    });
  });
});
