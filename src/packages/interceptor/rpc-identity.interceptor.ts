import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { RmqContext } from '@nestjs/microservices';
import { Observable, from, mergeMap } from 'rxjs';
import {
  carriesIdentity,
  stripRpcIdentitySeal,
  verifyRpcIdentity,
} from '@packages/helpers/rpc-identity.helper';
import {
  RPC_REPLAY_TTL_SECONDS,
  type RpcReplayClaim,
  rpcReplayKey,
} from '@packages/helpers/rpc-replay.helper';

/**
 * Responder side of the identity seal (see rpc-identity.helper.ts). A message that names a user or a
 * role is honoured only when it was sealed with RPC_ACTOR_SECRET; anything else gets 403. The seal
 * fields are removed before the handler runs. With `claim` set, each seal is honoured once (its
 * `identityBind` covers the pattern and payload), so a resent message gets 403.
 */
@Injectable()
export class RpcIdentityInterceptor implements NestInterceptor {
  constructor(
    private readonly secrets: string[],
    private readonly claim?: RpcReplayClaim,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'rpc') return next.handle();
    const rpc = context.switchToRpc();
    const data = rpc.getData<unknown>();
    if (!carriesIdentity(data)) return next.handle();
    const pattern = rpc.getContext<RmqContext>().getPattern();
    if (!this.secrets.some((secret) => verifyRpcIdentity(pattern, data, secret))) {
      throw new ForbiddenException('FORBIDDEN_RPC_IDENTITY');
    }
    const bind = (data as { identityBind: string }).identityBind;
    stripRpcIdentitySeal(data);
    if (!this.claim) return next.handle();
    return from(this.claim(rpcReplayKey('id', bind), RPC_REPLAY_TTL_SECONDS)).pipe(
      mergeMap((fresh) => {
        if (!fresh) throw new ForbiddenException('FORBIDDEN_RPC_REPLAY');
        return next.handle();
      }),
    );
  }
}
