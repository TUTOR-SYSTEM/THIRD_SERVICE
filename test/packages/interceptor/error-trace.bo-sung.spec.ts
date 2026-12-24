import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { ErrorInterceptor } from '@packages/interceptor/error.interceptor';
import { TraceContextInterceptor } from '@packages/interceptor/trace-context.interceptor';
import { formatErrorLog, traceTag } from '@packages/helpers/describe-error.helper';
import { runWithRequestContext } from '@packages/context/request-context';

const failing = (error: unknown): CallHandler => ({ handle: () => throwError(() => error) });
const httpContext = { getClass: () => undefined, getHandler: () => undefined } as never;
const rpcContext = {
  getType: () => 'rpc',
  switchToRpc: () => ({
    getContext: () => ({
      getPattern: () => 'redis.get',
      getMessage: () => ({ properties: { headers: {} } }),
    }),
  }),
} as unknown as ExecutionContext;

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('ErrorInterceptor - lỗi ràng buộc Postgres', () => {
  const run = (error: unknown) =>
    lastValueFrom(new ErrorInterceptor().intercept(httpContext, failing(error)));

  it.each([
    ['23503', BadRequestException, 'foreign key violation'],
    ['23502', BadRequestException, 'not-null violation'],
    ['23514', BadRequestException, 'check constraint'],
    ['23505', ConflictException, 'duplicate value'],
  ])('mã %s được đổi thành lỗi HTTP phù hợp', async (code, type, text) => {
    await expect(run({ code })).rejects.toBeInstanceOf(type);
    await expect(run({ cause: { code } })).rejects.toThrow(text);
  });

  it.each(['chuỗi lỗi', null, { code: '99999' }])(
    'lỗi lạ (%j) thành 500 với thông báo chung',
    async (error) => {
      await expect(run(error)).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(run(error)).rejects.toThrow('Internal server error');
    },
  );
});

describe('TraceContextInterceptor - vòng đời luồng RPC', () => {
  const interceptor = new TraceContextInterceptor();

  it('chuyển tiếp giá trị và ghi log khi hoàn tất', async () => {
    const log = jest.spyOn(Logger.prototype, 'log');

    await expect(
      lastValueFrom(interceptor.intercept(rpcContext, { handle: () => of('xong') })),
    ).resolves.toBe('xong');
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/redis\.get -> .*\d+ms/));
  });

  it('chuyển tiếp lỗi và ghi log lỗi', async () => {
    const error = jest.spyOn(Logger.prototype, 'error');

    await expect(
      lastValueFrom(interceptor.intercept(rpcContext, failing(new Error('hỏng')))),
    ).rejects.toThrow('hỏng');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('[RPC ERROR] redis.get'));
  });
});

describe('traceTag / formatErrorLog', () => {
  it('rỗng khi nằm ngoài một request', () => {
    expect(traceTag()).toBe('');
    expect(formatErrorLog('nhãn', new Error('x'))).toMatch(/^nhãn - /);
  });

  it.each([
    ['cha', true],
    [undefined, false],
  ])('gắn id theo dõi (parentTraceId=%s)', (parentTraceId, hasParent) => {
    runWithRequestContext(
      { correlationId: 'c', traceId: 't', parentTraceId, serviceName: 's' },
      () => {
        expect(traceTag()).toContain('correlationId=c traceId=t');
        expect(traceTag().includes('parentTraceId')).toBe(hasParent);
      },
    );
  });
});
