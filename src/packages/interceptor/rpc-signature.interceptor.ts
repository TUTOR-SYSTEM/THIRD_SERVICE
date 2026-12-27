import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { RmqContext } from '@nestjs/microservices';
import { Observable } from 'rxjs';
import { requiresRpcSignature } from '@packages/helpers/redis-keys.policy';
import { stripRpcSignature, verifyRpcSignature } from '@packages/helpers/rpc-signature.helper';
import {
  isRedelivered,
  type RpcReplayGuard,
  rpcReplayKey,
  rpcVerificationTime,
  runOnce,
} from '@packages/helpers/rpc-replay.helper';
import type { RpcCallerCheck } from '@packages/helpers/rpc-caller.policy';

/** Plain handler name, such as `redis.get`. */
const PLAIN_PATTERN = /^[A-Za-z0-9_.-]+$/;

/**
 * Responder side of rpcSig (see rpc-signature.helper.ts). Refuses a message the policy requires to
 * be signed when its signature is missing, stale or wrong, and removes the signature fields before
 * the handler runs. Registered after RpcIdentityInterceptor; the two rules cover disjoint patterns.
 * With `guard` set, each signature is honoured once (replay guard); a resend gets 403, except a
 * broker redelivery of a message that never finished.
 */
@Injectable()
export class RpcSignatureInterceptor implements NestInterceptor {
  constructor(
    private readonly secrets: string[],
    private readonly guard?: RpcReplayGuard,
    private readonly callerCheck?: RpcCallerCheck,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'rpc') return next.handle();
    const rpc = context.switchToRpc();
    const data = rpc.getData<unknown>();
    const pattern = rpc.getContext<RmqContext>().getPattern();
    // Nest JSON-parses the pattern to find the handler, while the rules below read it as sent, so
    // any other spelling of a handler name is refused.
    if (!PLAIN_PATTERN.test(pattern)) {
      throw new ForbiddenException('FORBIDDEN_RPC_PATTERN');
    }
    if (!requiresRpcSignature(pattern, data)) {
      stripRpcSignature(data);
      return next.handle();
    }
    const redelivered = !!this.guard && isRedelivered(rpc.getContext<RmqContext>());
    const signedAt = (data as { rpcSigTs?: unknown } | undefined)?.rpcSigTs;
    const now = rpcVerificationTime(signedAt, redelivered);
    const verified = this.secrets.filter((secret) =>
      verifyRpcSignature(pattern, data, secret, now),
    );
    const role = (data as { role?: unknown } | undefined)?.role;
    if (verified.length === 0 || this.callerCheck?.(verified, pattern, role) === false) {
      throw new ForbiddenException('FORBIDDEN_RPC_SIGNATURE');
    }
    const sig = (data as { rpcSig: string }).rpcSig;
    stripRpcSignature(data);
    if (!this.guard) return next.handle();
    return runOnce(this.guard, rpcReplayKey('sig', sig), redelivered, () => next.handle());
  }
}
