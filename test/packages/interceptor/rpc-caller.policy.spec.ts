import { lastValueFrom, of } from 'rxjs';
import { rpcCallerCheck } from '@packages/helpers/rpc-caller.policy';
import { sealRpcIdentity } from '@packages/helpers/rpc-identity.helper';
import { rpcPeerKeys, rpcSecretsOfPeers } from '@packages/helpers/rpc-keys.helper';
import { signRpcMessage } from '@packages/helpers/rpc-signature.helper';
import { RpcIdentityInterceptor } from '@packages/interceptor/rpc-identity.interceptor';
import { RpcSignatureInterceptor } from '@packages/interceptor/rpc-signature.interceptor';

const env = {
  RPC_KEY_GATEWAY_THIRD: 'g'.repeat(32),
  RPC_KEY_THIRD_USER: 'u'.repeat(32),
  RPC_KEY_TUTOR_THIRD: 't'.repeat(32),
  RPC_ACTOR_SECRET: 'l'.repeat(32),
};
const keys = rpcPeerKeys('third', env);
const secrets = keys.map((key) => key.secret);
const check = rpcCallerCheck(keys);

const ctx = (pattern: string, data: unknown) =>
  ({
    getType: () => 'rpc',
    switchToRpc: () => ({
      getData: () => data,
      getContext: () => ({ getPattern: () => pattern }),
    }),
  }) as never;

const sealed = (secret: string, pattern: string, role: string) => () =>
  new RpcIdentityInterceptor(secrets, undefined, check).intercept(
    ctx(pattern, sealRpcIdentity({ userId: 'u1', role }, pattern, secret)),
    { handle: () => of('ok') },
  );

describe('giới hạn khoá RPC theo service gửi (L1)', () => {
  it('đủ khoá cặp thì khoá legacy không còn được nhận', () => {
    expect(secrets).not.toContain(env.RPC_ACTOR_SECRET);
    expect(() => sealed(env.RPC_ACTOR_SECRET, 'notification.create', 'ADMIN')()).toThrow(
      'FORBIDDEN_RPC_IDENTITY',
    );
  });

  it('chỉ lấy khoá của peer được nêu', () => {
    expect(rpcSecretsOfPeers('third', ['gateway'], env)).toEqual([env.RPC_KEY_GATEWAY_THIRD]);
  });

  it.each([
    ['gateway', env.RPC_KEY_GATEWAY_THIRD, 'upload.delete', 'ADMIN'],
    ['tutor', env.RPC_KEY_TUTOR_THIRD, 'notification.create', 'SYSTEM'],
    ['user', env.RPC_KEY_THIRD_USER, 'notification.create', 'SYSTEM'],
  ])('%s được gọi %s với role %s', async (_peer, secret, pattern, role) => {
    await expect(lastValueFrom(sealed(secret, pattern, role)())).resolves.toBe('ok');
  });

  it.each([
    ['gateway', env.RPC_KEY_GATEWAY_THIRD, 'notification.create', 'SYSTEM'],
    ['tutor', env.RPC_KEY_TUTOR_THIRD, 'notification.create', 'ADMIN'],
    ['tutor', env.RPC_KEY_TUTOR_THIRD, 'upload.delete', 'SYSTEM'],
    ['user', env.RPC_KEY_THIRD_USER, 'notification.create', 'ADMIN'],
    ['user', env.RPC_KEY_THIRD_USER, 'notification.delete', 'SYSTEM'],
  ])('%s bị từ chối %s với role %s', (_peer, secret, pattern, role) => {
    expect(sealed(secret, pattern, role)).toThrow('FORBIDDEN_RPC_IDENTITY');
  });

  it('khoá tutor không ký được email.*', () => {
    const data = signRpcMessage({ to: 'a@b.vn' }, 'email.test', env.RPC_KEY_TUTOR_THIRD);
    expect(() =>
      new RpcSignatureInterceptor(secrets, undefined, check).intercept(ctx('email.test', data), {
        handle: () => of('sent'),
      }),
    ).toThrow('FORBIDDEN_RPC_SIGNATURE');
  });
});
