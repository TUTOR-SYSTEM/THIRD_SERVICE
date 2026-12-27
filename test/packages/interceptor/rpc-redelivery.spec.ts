import { lastValueFrom, of, Subject, throwError } from 'rxjs';
import { sealRpcIdentity } from '@packages/helpers/rpc-identity.helper';
import type { RpcClaimResult, RpcReplayGuard } from '@packages/helpers/rpc-replay.helper';
import { signRpcMessage } from '@packages/helpers/rpc-signature.helper';
import { RpcIdentityInterceptor } from '@packages/interceptor/rpc-identity.interceptor';
import { RpcSignatureInterceptor } from '@packages/interceptor/rpc-signature.interceptor';

const SECRET = 'test-rpc-secret';
const HOUR = 60 * 60 * 1000;

function ctx(pattern: string, data: unknown, redelivered: boolean) {
  return {
    getType: () => 'rpc',
    switchToRpc: () => ({
      getData: () => data,
      getContext: () => ({
        getPattern: () => pattern,
        getMessage: () => ({ fields: { redelivered } }),
      }),
    }),
  } as never;
}

const guard = (result: RpcClaimResult = 'run') => ({
  claim: jest.fn<Promise<RpcClaimResult>, [string, boolean]>().mockResolvedValue(result),
  done: jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined),
  failed: jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined),
});

const mail = (signedAt = Date.now()) =>
  signRpcMessage({ to: 'a@b.vn' }, 'email.send', SECRET, signedAt) as Record<string, unknown>;

const run = (
  g: RpcReplayGuard,
  data: Record<string, unknown>,
  redelivered: boolean,
  handle = () => of('sent') as ReturnType<typeof of>,
) =>
  lastValueFrom(
    new RpcSignatureInterceptor([SECRET], g).intercept(
      ctx('email.send', { ...data }, redelivered),
      { handle },
    ),
  );

describe('Message được giao lại sau crash (B-02)', () => {
  it('chạy lại message chưa xong rồi đánh dấu done', async () => {
    const g = guard();
    await expect(run(g, mail(), true)).resolves.toBe('sent');
    expect(g.claim).toHaveBeenCalledWith(expect.any(String), true);
    expect(g.done).toHaveBeenCalledTimes(1);
  });

  it('chấp nhận chữ ký quá 5 phút chỉ khi broker giao lại, và trong 24 giờ', async () => {
    const old = mail(Date.now() - HOUR);
    await expect(run(guard(), old, true)).resolves.toBe('sent');
    expect(() => run(guard(), old, false)).toThrow('FORBIDDEN_RPC_SIGNATURE');
    expect(() => run(guard(), mail(Date.now() - 25 * HOUR), true)).toThrow(
      'FORBIDDEN_RPC_SIGNATURE',
    );
  });

  it('vẫn kiểm MAC với message giao lại', () => {
    const tampered = { ...mail(Date.now() - HOUR), to: 'x@y.vn' };
    expect(() => run(guard(), tampered, true)).toThrow('FORBIDDEN_RPC_SIGNATURE');
  });

  it('áp dụng cùng quy tắc cho identity seal', async () => {
    const sealed = sealRpcIdentity(
      { userId: 'u1', role: 'TUTOR' },
      'notification.create',
      SECRET,
      Date.now() - HOUR,
    ) as Record<string, unknown>;
    const interceptor = new RpcIdentityInterceptor([SECRET], guard());
    await expect(
      lastValueFrom(
        interceptor.intercept(ctx('notification.create', { ...sealed }, true), {
          handle: () => of('ok'),
        }),
      ),
    ).resolves.toBe('ok');
  });

  it('không đánh dấu done khi handler lỗi', async () => {
    const g = guard();
    await expect(run(g, mail(), false, () => throwError(() => new Error('smtp')))).rejects.toThrow(
      'smtp',
    );
    expect(g.done).not.toHaveBeenCalled();
    expect(g.failed).toHaveBeenCalledTimes(1);
  });

  it('lỗi Redis khi rút TTL vẫn trả về lỗi gốc của handler', async () => {
    const g = guard();
    g.failed.mockRejectedValue(new Error('redis down'));
    await expect(run(g, mail(), false, () => throwError(() => new Error('smtp')))).rejects.toThrow(
      'smtp',
    );
  });

  it('lỗi Redis khi ghi done không làm hỏng message đã xử lý xong', async () => {
    const g = guard();
    g.done.mockRejectedValue(new Error('redis down'));
    await expect(run(g, mail(), false)).resolves.toBe('sent');
  });

  it('quá số lần thử thì lỗi 503 để vào DLQ, không phải 4xx bị bỏ', async () => {
    await expect(run(guard('exhausted'), mail(), true)).rejects.toMatchObject({ status: 503 });
  });

  it('bản giao lại trong cùng process chờ lần đầu, không chạy lần hai', async () => {
    const data = mail();
    const pending = new Subject<string>();
    const handle = jest.fn(() => pending);
    const g = guard();
    const first = run(g, data, false, handle);
    const again = run(g, data, true, handle);
    await new Promise((resolve) => setImmediate(resolve));

    pending.next('sent');
    pending.complete();
    await expect(first).resolves.toBe('sent');
    await expect(again).resolves.toBe('sent');
    expect(handle).toHaveBeenCalledTimes(1);
    expect(g.claim).toHaveBeenCalledTimes(1);
  });
});
