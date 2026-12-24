import { ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { ThrottleOptions } from '@packages/decorators';
import { TokenBucketGuard } from './token-bucket.guard';

/** Per client IP across all routes; generous, because users behind one NAT share it. */
export const IP_THROTTLE: ThrottleOptions = { limit: 300, ttl: 60 };

/**
 * Runs before `JwtAuthGuard` (report S-06): a request with a missing, bad or revoked token is
 * rejected there and would never reach the per-user `TokenBucketGuard`. Fails open like it.
 */
@Injectable()
export class IpRateLimitGuard extends TokenBucketGuard {
  protected resolveOptions(_context: ExecutionContext): ThrottleOptions {
    return IP_THROTTLE;
  }

  protected buildKey(request: Request): string {
    return `ratelimit:ip:${request.ip ?? 'anonymous'}`;
  }
}
