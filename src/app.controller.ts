import { Public } from '@packages/decorators';
import {
  Controller,
  Get,
  Inject,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { ApiTags, ApiOperation, ApiResponse as SwaggerResponse } from '@nestjs/swagger';
import { AppService } from './app.service';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { RedisService } from './features/redis/redis.service';
import { DRIZZLE } from './database/database.module';
import { isRpcListenerReady } from '@packages/helpers/readiness';

/** Each dependency check is bounded, so a hung connection reports not-ready instead of hanging. */
const READY_CHECK_TIMEOUT_MS = 2_000;

async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

@ApiTags('Health')
@Controller()
export class AppController {
  private readonly logger = new Logger(AppController.name);
  constructor(
    private readonly appService: AppService,
    private readonly redisService: RedisService,
    @Optional()
    @Inject(DRIZZLE)
    private readonly db?: PostgresJsDatabase<Record<string, never>>,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Health check', description: 'Returns a simple health check response' })
  @SwaggerResponse({
    status: 200,
    description: 'Server is running',
    schema: { type: 'string', example: 'Hello World!' },
  })
  getHello(): string {
    return this.appService.getHello();
  }

  /**
   * Readiness for deploys (L13): 200 only when Redis answers PING, Postgres answers `select 1` and
   * the RabbitMQ listener is bound; otherwise 503 with which part failed (no error details).
   */
  @Public()
  @Get('health/ready')
  @ApiOperation({
    summary: 'Readiness check',
    description: 'Redis, Postgres and RabbitMQ listener',
  })
  @SwaggerResponse({ status: 200, description: 'All dependencies are ready' })
  @SwaggerResponse({ status: 503, description: 'At least one dependency is not ready' })
  async ready(): Promise<{ redis: boolean; database: boolean; rabbitmq: boolean }> {
    const [redis, database] = await Promise.all([
      within(this.redisService.client.ping(), READY_CHECK_TIMEOUT_MS).then(
        (pong) => pong === 'PONG',
        () => false,
      ),
      this.db
        ? within(this.db.execute(sql`select 1`), READY_CHECK_TIMEOUT_MS).then(
            () => true,
            () => false,
          )
        : Promise.resolve(false),
    ]);
    const checks = { redis, database, rabbitmq: isRpcListenerReady() };
    if (!checks.redis || !checks.database || !checks.rabbitmq) {
      this.logger.warn(`[HEALTH] not ready: ${JSON.stringify(checks)}`);
      throw new ServiceUnavailableException({ message: 'NOT_READY', ...checks });
    }
    return checks;
  }

  @MessagePattern('health.redis')
  async checkRedisHealth(@Payload() _payload?: { fetchData?: boolean }): Promise<unknown> {
    this.logger.log('[HEALTH] Checking Redis connection');
    try {
      const client = this.redisService.client;
      const pong = await client.ping();

      // Liveness only: no key counts, memory info or key names for RPC publishers.
      return {
        status: 'healthy',
        cache: 'Redis',
        connection: 'connected',
        timestamp: new Date().toISOString(),
        message: 'Redis connection is healthy',
        ping: pong,
      };
    } catch (error) {
      this.logger.error(`[HEALTH] Redis connection failed: ${error}`);
      return {
        status: 'unhealthy',
        cache: 'Redis',
        connection: 'failed',
        timestamp: new Date().toISOString(),
        message: 'Redis unavailable',
      };
    }
  }
}
