import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { RmqContext } from '@nestjs/microservices';
import { Observable } from 'rxjs';
import {
  carriesIdentity,
  stripRpcIdentitySeal,
  verifyRpcIdentity,
} from '@packages/helpers/rpc-identity.helper';
import {
  isRedelivered,
  type RpcReplayGuard,
  rpcReplayKey,
  rpcVerificationTime,
  runOnce,
} from '@packages/helpers/rpc-replay.helper';
import type { RpcCallerCheck } from '@packages/helpers/rpc-caller.policy';

/**
 * Responder side of the identity seal (see rpc-identity.helper.ts). A message that names a user or a
 * role is honoured only when it was sealed with RPC_ACTOR_SECRET; anything else gets 403. The seal
 * fields are removed before the handler runs. With `guard` set, each seal is honoured once (its
 * `identityBind` covers the pattern and payload), so a resent message gets 403, except a broker
 * redelivery of a message that never finished.
 */
@Injectable()
export class RpcIdentityInterceptor implements NestInterceptor {
  constructor(
    private readonly secrets: string[],
    private readonly guard?: RpcReplayGuard,
    private readonly callerCheck?: RpcCallerCheck,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'rpc') return next.handle();
    const rpc = context.switchToRpc();
    const data = rpc.getData<unknown>();
    if (!carriesIdentity(data)) return next.handle();
    const pattern = rpc.getContext<RmqContext>().getPattern();
    const redelivered = !!this.guard && isRedelivered(rpc.getContext<RmqContext>());
    const signedAt = (data as { identitySigTs?: unknown }).identitySigTs;
    const now = rpcVerificationTime(signedAt, redelivered);
    const verified = this.secrets.filter((secret) => verifyRpcIdentity(pattern, data, secret, now));
    const role = (data as { role?: unknown } | undefined)?.role;
    if (verified.length === 0 || this.callerCheck?.(verified, pattern, role) === false) {
      throw new ForbiddenException('FORBIDDEN_RPC_IDENTITY');
    }
    const bind = (data as { identityBind: string }).identityBind;
    stripRpcIdentitySeal(data);
    if (!this.guard) return next.handle();
    return runOnce(this.guard, rpcReplayKey('id', bind), redelivered, () => next.handle());
  }
}
