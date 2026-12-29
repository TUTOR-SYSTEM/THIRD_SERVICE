// Load env vars before any other import so a future RmqProducer/ClientsModule
// (module-top-level `process.env.RABBITMQ_URL` reads) never races ConfigModule's
// dotenv loading — see gateway/USER's main.ts for the bug this prevents.
import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { getJwtTokensConfig } from '@packages/configs/jwt-sign.config';
import { resolveCorsOrigins, resolveTrustProxy } from '@packages/helpers';
import { Logger } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { MicroserviceOptions, RmqOptions } from '@nestjs/microservices';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { ResponseInterceptor } from '@packages/interceptor/response.interceptor';
import { ErrorInterceptor } from '@packages/interceptor';
import { HttpExceptionFilter, RpcExceptionFilter } from '@packages/filters';
import { RmqAckInterceptor, TraceContextInterceptor } from '@packages/interceptor';
import { RpcIdentityInterceptor } from '@packages/interceptor/rpc-identity.interceptor';
import { RpcSignatureInterceptor } from '@packages/interceptor/rpc-signature.interceptor';
import { RedisService } from './features/redis/redis.service';
import { resolveRabbitMqConnection } from '@packages/helpers/rmq-url.helper';
import { assertRpcKeys } from '@packages/helpers/rpc-keys.helper';
import {
  assertDeadLetterTopologySafe,
  deadLetterPolicyCommand,
  deadLetterRetentionPolicyCommand,
  DLQ_MAX_LENGTH,
  DLQ_MESSAGE_TTL_MS,
} from '@packages/helpers/rmq-dead-letter.helper';
import {
  RPC_MAX_ATTEMPTS,
  RPC_REPLAY_TTL_SECONDS,
  RPC_SETTLED_TTL_SECONDS,
  type RpcReplayGuard,
} from '@packages/helpers/rpc-replay.helper';
import { assertRpcCallerLimits, rpcCallerCheck } from '@packages/helpers/rpc-caller.policy';
import { rmqServer } from '@packages/helpers/rmq-exchange';
import { markRpcListenerReady } from '@packages/helpers/readiness';

async function bootstrap() {
  // third-service verifies the user identity gateway/tutor seal on RPC: the secret is required.
  // F-27: one key per service pair (RPC_KEY_*), each at least 32 chars; refuse weak or missing keys at boot.
  const rpcKeys = assertRpcKeys('third');
  // L1: per-peer limits only hold when every peer has its own key. Production refuses a shared key.
  const sharedKeyWarning = assertRpcCallerLimits();
  if (sharedKeyWarning) Logger.warn(sharedKeyWarning, 'Bootstrap');
  // Broker settings come from RABBITMQ_USER/PASSWORD/PORT/HOST/VHOST in .env (RABBITMQ_URL only as fallback).
  const rabbitMq = resolveRabbitMqConnection();
  if (!rabbitMq) {
    throw new Error(
      'RabbitMQ is not configured: set RABBITMQ_USER, RABBITMQ_PASSWORD and RABBITMQ_PORT',
    );
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn', 'log', 'debug', 'verbose'],
  });

  // Fail fast at boot when no JWT secret is configured (no insecure fallback).
  getJwtTokensConfig(app.get(ConfigService));

  // Run onModuleDestroy (Redis quit, etc.) and drain RMQ on SIGTERM/SIGINT.
  app.enableShutdownHooks();
  app.disable('x-powered-by');

  const trustProxy = resolveTrustProxy();
  if (trustProxy !== undefined) {
    app.set('trust proxy', trustProxy);
  }

  app.enableCors({ origin: resolveCorsOrigins(), credentials: true });
  app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector)));
  app.useGlobalInterceptors(new ErrorInterceptor());
  app.useGlobalFilters(new HttpExceptionFilter());

  // `deferInitialization: true` is required: by default `connectMicroservice()` synchronously
  // calls `registerListeners()` before returning, which binds every @MessagePattern handler to
  // whatever global filters exist *at that moment* (none) — a `useGlobalFilters()` call after
  // that point is silently too late (Nest logs "Cannot apply global exception filters:
  // registration must occur before initialization" and the base `BaseRpcExceptionFilter`
  // fallback keeps handling errors instead). Deferring means listener registration happens
  // inside `startAllMicroservices()` → `listen()`, after our filter is already in place.
  //
  // Dead-letter exchange and DLQ for rejected messages (report F-14). Declared before the listener
  // starts; the policy that routes `third_queue` to it is set once on the broker (see helper).
  const workQueue = process.env.THIRD_QUEUE ?? 'third_queue';
  // F-33: never let a broker outage block the HTTP API from starting.
  const dlq = await assertDeadLetterTopologySafe(rabbitMq, workQueue);
  if (dlq) {
    Logger.log(
      `DLQ ready: ${dlq.queue} (exchange ${dlq.exchange}). Policy needed on the broker: ${deadLetterPolicyCommand(workQueue)}`,
      'Bootstrap',
    );
  }
  // F-24: DLQ retention is declared when the queue is created; an older queue needs this policy.
  Logger.log(
    `DLQ retention: TTL ${DLQ_MESSAGE_TTL_MS / 3_600_000}h, max ${DLQ_MAX_LENGTH} messages. ` +
      `For a queue created before F-24 apply once: ${deadLetterRetentionPolicyCommand(workQueue)}`,
    'Bootstrap',
  );

  const rmqMicroservice = app.connectMicroservice<MicroserviceOptions>(
    rmqServer(
      {
        urls: [rabbitMq] as NonNullable<RmqOptions['options']>['urls'],
        queue: process.env.THIRD_QUEUE ?? 'third_queue',
        queueOptions: { durable: true },
        // Manual ack (see RmqAckInterceptor): messages stay unacked until the handler finishes,
        // so prefetchCount bounds in-flight work instead of being ignored under auto-ack.
        noAck: false,
        prefetchCount: 10,
      },
      ['gateway', 'user', 'tutor'],
    ),
    { deferInitialization: true },
  );

  // Global for this microservice only — every @MessagePattern handler gets it for free, no
  // per-controller @UseFilters(RpcExceptionFilter) needed. Kept off the HTTP `app` global
  // filters (RpcExceptionFilter expects an RPC context, not an Express Response).
  rmqMicroservice.useGlobalFilters(new RpcExceptionFilter());
  // Opens the correlationId/traceId/serviceName RequestContext for every @MessagePattern
  // handler — see [[rmq-rpc-plumbing]] memory.
  // Ack interceptor is outermost so it also sees failures raised by TraceContextInterceptor.
  // Replay guard: each rpcSig / identity seal is honoured once (marker in Redis); a broker
  // redelivery of an unfinished message runs again.
  const redisService = app.get(RedisService);
  // S-04: each peer's key is limited to the patterns and roles that peer really sends.
  const callerCheck = rpcCallerCheck();
  const replayGuard: RpcReplayGuard = {
    claim: (key, redelivered) =>
      redisService.claimRpcMessage(key, redelivered, RPC_REPLAY_TTL_SECONDS, RPC_MAX_ATTEMPTS),
    done: (key) => redisService.completeRpcMessage(key, RPC_SETTLED_TTL_SECONDS),
    failed: (key) => redisService.expireRpcMessage(key, RPC_SETTLED_TTL_SECONDS),
  };
  rmqMicroservice.useGlobalInterceptors(
    new RmqAckInterceptor(),
    new RpcIdentityInterceptor(rpcKeys, replayGuard, callerCheck),
    new RpcSignatureInterceptor(rpcKeys, replayGuard, callerCheck),
    new TraceContextInterceptor(),
  );

  // Opt-in: Swagger only in development/test or when ENABLE_SWAGGER=true (unset NODE_ENV is not enough).
  const swaggerEnabled =
    process.env.ENABLE_SWAGGER === 'true' ||
    process.env.NODE_ENV === 'development' ||
    process.env.NODE_ENV === 'test';
  if (swaggerEnabled) {
    const config = new DocumentBuilder()
      .setTitle('Third Service API')
      .setDescription('API documentation for third-service (email, notifications, uploads, redis)')
      .setVersion('1.0')
      .addBearerAuth(
        {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Enter JWT access token',
        },
        'access-token',
      )
      // ── Infra / utility features (the only tags this repo's controllers use) ──
      .addTag('Email')
      .addTag('Notifications')
      .addTag('Upload')
      .addTag('Health')
      .addTag('Redis')
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api-docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
  }

  const port = process.env.PORT ?? '4003';
  await app.listen(port);
  Logger.log(`[THIRD] listening on port ${port}`, 'Bootstrap');

  // HTTP is already up; a broker outage only degrades the RPC listener (F-33).
  void app
    .startAllMicroservices()
    .then(() => {
      // L13: GET /health/ready reports ready only from here on.
      markRpcListenerReady();
      Logger.log(
        `[THIRD] RabbitMQ listener bound (queue "${process.env.THIRD_QUEUE ?? 'third_queue'}")`,
        'Bootstrap',
      );
    })
    .catch((error: unknown) =>
      Logger.warn(
        `[THIRD] RabbitMQ listener failed to start (${(error as Error)?.message ?? 'unknown'}); HTTP stays up`,
        'Bootstrap',
      ),
    );
}
void bootstrap();
