import { ServiceUnavailableException } from '@nestjs/common';
import { AppController } from 'src/app.controller';
import { markRpcListenerReady } from '@packages/helpers/readiness';

describe('GET /health/ready (L13)', () => {
  const appService = { getHello: jest.fn() };
  const okRedis = () => ({ client: { ping: jest.fn().mockResolvedValue('PONG') } });
  const okDb = () => ({ execute: jest.fn().mockResolvedValue([{ '?column?': 1 }]) });

  afterEach(() => markRpcListenerReady(false));

  it('200 khi Redis, Postgres và listener RabbitMQ đều sẵn sàng', async () => {
    markRpcListenerReady();
    const controller = new AppController(appService as never, okRedis() as never, okDb() as never);

    await expect(controller.ready()).resolves.toEqual({
      redis: true,
      database: true,
      rabbitmq: true,
    });
  });

  it('503 khi listener RabbitMQ chưa bind', async () => {
    const controller = new AppController(appService as never, okRedis() as never, okDb() as never);
    jest.spyOn(controller['logger'], 'warn').mockImplementation(() => undefined);

    await expect(controller.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it.each([
    ['Redis lỗi', { client: { ping: jest.fn().mockRejectedValue(new Error('down')) } }, okDb()],
    ['Postgres lỗi', okRedis(), { execute: jest.fn().mockRejectedValue(new Error('down')) }],
    ['không có kết nối Postgres', okRedis(), undefined],
  ])('503 khi %s, không lộ chi tiết lỗi', async (_name, redis, db) => {
    markRpcListenerReady();
    const controller = new AppController(appService as never, redis as never, db as never);
    jest.spyOn(controller['logger'], 'warn').mockImplementation(() => undefined);

    const err = (await controller.ready().catch((e: unknown) => e)) as ServiceUnavailableException;
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(JSON.stringify(err.getResponse())).not.toContain('down');
  });

  it('503 khi Redis treo quá thời gian chờ', async () => {
    jest.useFakeTimers();
    markRpcListenerReady();
    const redis = { client: { ping: jest.fn(() => new Promise(() => undefined)) } };
    const controller = new AppController(appService as never, redis as never, okDb() as never);
    jest.spyOn(controller['logger'], 'warn').mockImplementation(() => undefined);

    const result = controller.ready().catch((e: unknown) => e);
    await jest.advanceTimersByTimeAsync(2_100);
    expect(await result).toBeInstanceOf(ServiceUnavailableException);
    jest.useRealTimers();
  });
});
