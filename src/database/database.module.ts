import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import * as schema from './schema';
import { describeError, validateRequiredEnvs } from '@packages/helpers';

// esModuleInterop wraps the schema in a null-prototype `default` namespace that drizzle's is() chokes on.
const tables = Object.fromEntries(
  Object.entries(schema as Record<string, unknown>).filter(([key]) => key !== 'default'),
);

export const DRIZZLE = 'DRIZZLE';
export const DATABASE_ENVS = [
  'POSTGRES_HOST',
  'POSTGRES_PORT',
  'POSTGRES_DB',
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
] as const;
@Global()
@Module({
  providers: [
    {
      provide: DRIZZLE,
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => {
        const logger = new Logger(DatabaseModule.name);

        // Nếu không dùng DATABASE_URL thì validate từng biến
        const databaseUrl = configService.get<string>('DATABASE_URL')?.trim();

        if (!databaseUrl) {
          validateRequiredEnvs(configService, DATABASE_ENVS);
        }

        const connectionString =
          databaseUrl ||
          (() => {
            const url = new URL(
              `postgres://${configService.getOrThrow('POSTGRES_HOST')}:${configService.getOrThrow(
                'POSTGRES_PORT',
              )}/${configService.getOrThrow('POSTGRES_DB')}`,
            );

            url.username = configService.getOrThrow('POSTGRES_USER');
            url.password = configService.getOrThrow('POSTGRES_PASSWORD');

            return url.toString();
          })();

        // host:port/db only — never the credentials
        const target = (() => {
          try {
            const u = new URL(connectionString);
            return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
          } catch {
            return 'invalid connection string';
          }
        })();

        const client = postgres(connectionString);

        const MAX_RETRIES = 3;
        const RETRY_DELAY_MS = 2000;

        for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
          try {
            await client`SELECT 1`;
            logger.log('✅ PostgreSQL connected.');
            return drizzle(client, { schema: tables });
          } catch (error) {
            logger.warn(
              `PostgreSQL connection attempt ${attempt}/${MAX_RETRIES} failed (${target}): ${describeError(error)}`,
            );

            if (attempt === MAX_RETRIES) {
              logger.error(
                `❌ PostgreSQL connect failed after ${MAX_RETRIES} attempts (${target}): ${describeError(error)}`,
                (error as Error)?.stack,
              );
              // Release the pool too; nothing else holds this client.
              void Promise.resolve()
                .then(() => client.end({ timeout: 1 }))
                .catch(() => undefined);
              throw new Error(`PostgreSQL connect failed (${target}): ${describeError(error)}`, {
                cause: error,
              });
            }

            await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          }
        }
      },
    },
  ],
  exports: [DRIZZLE],
})
export class DatabaseModule {}
