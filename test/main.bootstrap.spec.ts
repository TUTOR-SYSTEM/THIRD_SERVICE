/* eslint-disable @typescript-eslint/no-require-imports -- cần require trong isolateModules để nạp lại main.ts */
const create = jest.fn();
const resolveRabbit = jest.fn();
const assertDlq = jest.fn();
const createDocument = jest.fn(() => ({}));
const setupSwagger = jest.fn();
const assertRpcKeys = jest.fn(() => ({}));
const getJwtTokensConfig = jest.fn();
const resolveTrustProxy = jest.fn();

jest.mock('dotenv/config', () => ({}));
jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));
// AppModule thật chạy ConfigModule.forRoot khi import, nạp `.env` của máy (vd. PORT) đè lên môi trường test.
jest.mock('../src/app.module', () => ({ AppModule: class {} }));
jest.mock('@nestjs/core', () => ({
  ...jest.requireActual('@nestjs/core'),
  NestFactory: { create },
}));
jest.mock('@nestjs/swagger', () => {
  const actual = jest.requireActual('@nestjs/swagger');
  return { ...actual, SwaggerModule: { createDocument, setup: setupSwagger } };
});
jest.mock('@packages/helpers/rmq-url.helper', () => ({
  resolveRabbitMqConnection: resolveRabbit,
}));
jest.mock('@packages/helpers/rpc-keys.helper', () => ({
  ...jest.requireActual('@packages/helpers/rpc-keys.helper'),
  assertRpcKeys,
}));
jest.mock('@packages/configs/jwt-sign.config', () => ({
  ...jest.requireActual('@packages/configs/jwt-sign.config'),
  getJwtTokensConfig,
}));
jest.mock('@packages/helpers', () => ({
  ...jest.requireActual('@packages/helpers'),
  resolveTrustProxy,
}));
jest.mock('@packages/helpers/rmq-dead-letter.helper', () => ({
  ...jest.requireActual('@packages/helpers/rmq-dead-letter.helper'),
  assertDeadLetterTopologySafe: assertDlq,
}));

const makeApp = () => {
  const microservice = { useGlobalFilters: jest.fn(), useGlobalInterceptors: jest.fn() };
  const redis = {
    claimRpcMessage: jest.fn().mockResolvedValue('run'),
    completeRpcMessage: jest.fn().mockResolvedValue(undefined),
  };
  const app = {
    get: jest.fn(() => redis),
    enableShutdownHooks: jest.fn(),
    disable: jest.fn(),
    set: jest.fn(),
    enableCors: jest.fn(),
    useGlobalInterceptors: jest.fn(),
    useGlobalFilters: jest.fn(),
    connectMicroservice: jest.fn(() => microservice),
    listen: jest.fn().mockResolvedValue(undefined),
    startAllMicroservices: jest.fn().mockResolvedValue(undefined),
  };
  return { app, microservice, redis };
};

/** `main.ts` tự chạy `bootstrap()` khi được import, nên mỗi test nạp lại module rồi chờ hàng đợi. */
const log = jest.fn();
const warn = jest.fn();

const runMain = async () => {
  jest.isolateModules(() => {
    // Logger phải lấy từ cùng registry cô lập với main.ts.
    const { Logger } = require('@nestjs/common');
    jest.spyOn(Logger, 'log').mockImplementation(log);
    jest.spyOn(Logger, 'warn').mockImplementation(warn);
    require('src/main');
  });
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

describe('Khởi động ứng dụng (main.ts)', () => {
  const env = { ...process.env };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...env };
    delete process.env.PORT;
    delete process.env.THIRD_QUEUE;
    delete process.env.ENABLE_SWAGGER;
    process.env.NODE_ENV = 'production';
    resolveRabbit.mockReturnValue({ hostname: 'localhost' });
    resolveTrustProxy.mockReturnValue(undefined);
    assertDlq.mockResolvedValue({ queue: 'third_queue.dlq', exchange: 'third_queue.dlx' });
  });

  afterEach(() => {
    process.env = env;
    jest.restoreAllMocks();
  });

  it('nghe cổng 4003, gắn hàng đợi third_queue ở chế độ ack thủ công', async () => {
    const { app, microservice } = makeApp();
    create.mockResolvedValue(app);

    await runMain();

    expect(app.listen).toHaveBeenCalledWith('4003');
    expect(app.connectMicroservice).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          queue: 'third_queue',
          queueOptions: { durable: true },
          noAck: false,
          prefetchCount: 10,
        }),
      }),
      { deferInitialization: true },
    );
    expect(microservice.useGlobalFilters).toHaveBeenCalledTimes(1);
    expect(microservice.useGlobalInterceptors.mock.calls[0]).toHaveLength(4);
    expect(app.startAllMicroservices).toHaveBeenCalled();
    expect(app.set).not.toHaveBeenCalled();
    expect(setupSwagger).not.toHaveBeenCalled();
  });

  it('dùng PORT, THIRD_QUEUE và trust proxy khi được cấu hình', async () => {
    process.env.PORT = '5000';
    process.env.THIRD_QUEUE = 'hang_doi_rieng';
    resolveTrustProxy.mockReturnValue(1);
    const { app } = makeApp();
    create.mockResolvedValue(app);

    await runMain();

    expect(app.listen).toHaveBeenCalledWith('5000');
    expect(app.set).toHaveBeenCalledWith('trust proxy', 1);
    expect(assertDlq).toHaveBeenCalledWith(expect.anything(), 'hang_doi_rieng');
  });

  it.each([
    ['NODE_ENV=development', { NODE_ENV: 'development' }],
    ['NODE_ENV=test', { NODE_ENV: 'test' }],
    ['ENABLE_SWAGGER=true', { ENABLE_SWAGGER: 'true' }],
  ])('bật Swagger khi %s', async (_label, extra) => {
    Object.assign(process.env, extra);
    create.mockResolvedValue(makeApp().app);

    await runMain();

    expect(setupSwagger).toHaveBeenCalledWith(
      'api-docs',
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it('vẫn khởi động khi không khai báo được DLQ', async () => {
    assertDlq.mockResolvedValue(null);
    const { app } = makeApp();
    create.mockResolvedValue(app);

    await runMain();

    expect(app.listen).toHaveBeenCalled();
    expect(log.mock.calls.some(([m]) => String(m).startsWith('DLQ ready'))).toBe(false);
  });

  it.each([
    [new Error('broker chết'), 'broker chết'],
    [undefined, 'unknown'],
  ])('giữ HTTP chạy và chỉ cảnh báo khi listener RabbitMQ lỗi (%s)', async (error, text) => {
    const { app } = makeApp();
    app.startAllMicroservices.mockRejectedValue(error);
    create.mockResolvedValue(app);

    await runMain();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining(text), 'Bootstrap');
  });

  it('cơ chế chống phát lại RPC ghi trạng thái qua RedisService', async () => {
    const { app, microservice, redis } = makeApp();
    create.mockResolvedValue(app);

    await runMain();
    const interceptors = microservice.useGlobalInterceptors.mock.calls[0];
    const identity = interceptors[1] as unknown as {
      guard: {
        claim: (key: string, redelivered: boolean) => Promise<string>;
        done: (key: string) => Promise<void>;
      };
    };

    await expect(identity.guard.claim('khoa', true)).resolves.toBe('run');
    await identity.guard.done('khoa');
    expect(redis.claimRpcMessage).toHaveBeenCalledWith('khoa', true, 87000, 3);
    expect(redis.completeRpcMessage).toHaveBeenCalledWith('khoa', 87000);
  });
});
