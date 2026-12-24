import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';
import { RedisModule } from './features/redis/redis.module';
import { NotificationModule } from './features/notification/notification.module';
import { IpRateLimitGuard, JwtAuthGuard, LanguageGuard, TokenBucketGuard } from './packages/guards';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { UploadModule } from './features/uploads/upload.module';
import { EmailModule } from './features/email/email.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    DatabaseModule,
    EmailModule,
    RedisModule,
    NotificationModule,
    UploadModule,
    // No default secret: `JwtAuthGuard` always passes `resolveJwtAccessSecret(...)` explicitly, and
    // `main.ts` fail-fasts when it is missing. Registering `process.env.JWT_SECRET` here read an
    // unset variable at import time and was misleading (F-39).
    JwtModule.register({}),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // First: limits per IP before authentication can reject the request.
    {
      provide: APP_GUARD,
      useClass: IpRateLimitGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: LanguageGuard,
    },
    {
      provide: APP_GUARD,
      useClass: TokenBucketGuard,
    },
  ],
})
export class AppModule {}
