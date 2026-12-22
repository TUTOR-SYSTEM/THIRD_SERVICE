import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { RmqContext } from '@nestjs/microservices';
import { Observable, from, mergeMap } from 'rxjs';
import { requiresRpcSignature } from '@packages/helpers/redis-keys.policy';
import { stripRpcSignature, verifyRpcSignature } from '@packages/helpers/rpc-signature.helper';
import {
  RPC_REPLAY_TTL_SECONDS,
  type RpcReplayClaim,
  rpcReplayKey,
} from '@packages/helpers/rpc-replay.helper';

/** Plain handler name, such as `redis.get`. */
const PLAIN_PATTERN = /^[A-Za-z0-9_.-]+$/;

/**
 * Responder side of rpcSig (see rpc-signature.helper.ts). Refuses a message the policy requires to
 * be signed when its signature is missing, stale or wrong, and removes the signature fields before
 * the handler runs. Registered after RpcIdentityInterceptor; the two rules cover disjoint patterns.
 * With `claim` set, each signature is honoured once (replay guard); a resend gets 403.
 */
@Injectable()
export class RpcSignatureInterceptor implements NestInterceptor {
  constructor(
    private readonly secrets: string[],
    private readonly claim?: RpcReplayClaim,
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
    if (!this.secrets.some((secret) => verifyRpcSignature(pattern, data, secret))) {
      throw new ForbiddenException('FORBIDDEN_RPC_SIGNATURE');
    }
    const sig = (data as { rpcSig: string }).rpcSig;
    stripRpcSignature(data);
    if (!this.claim) return next.handle();
    return from(this.claim(rpcReplayKey('sig', sig), RPC_REPLAY_TTL_SECONDS)).pipe(
      mergeMap((fresh) => {
        if (!fresh) throw new ForbiddenException('FORBIDDEN_RPC_REPLAY');
        return next.handle();
      }),
    );
  }
}
