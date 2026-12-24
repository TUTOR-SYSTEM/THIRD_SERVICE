import { ArgumentsHost, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { Observable } from 'rxjs';
import { HttpExceptionFilter } from '@packages/filters/http-exception.filter';
import { RpcExceptionFilter } from '@packages/filters/rpc-exception.filter';

const makeHost = (request: Record<string, unknown> = { url: '/x' }) => {
  const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const host = {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ArgumentsHost;
  return { host, response };
};

/** The RPC filter returns an observable that errors with the payload; capture that payload. */
const rpcPayload = (exception: unknown): Promise<Record<string, unknown>> =>
  new Promise((resolve) => {
    (new RpcExceptionFilter().catch(exception, {} as ArgumentsHost) as Observable<never>).subscribe(
      {
        error: (payload: Record<string, unknown>) => resolve(payload),
      },
    );
  });

describe('HttpExceptionFilter — không có body phản hồi', () => {
  it('dùng thông điệp của exception khi getResponse() trả null', () => {
    const exception = {
      getStatus: () => 500,
      getResponse: () => null,
      message: 'kaboom',
      stack: 's',
    };
    const { host, response } = makeHost();
    new HttpExceptionFilter().catch(exception as unknown as HttpException, host);
    expect(response.json.mock.calls[0][0].message).toBe('kaboom');
  });
});

describe('RpcExceptionFilter — các dạng phản hồi', () => {
  it('dùng body dạng chuỗi làm thông điệp và để errors là undefined', async () => {
    const payload = await rpcPayload(new HttpException('plain text', HttpStatus.BAD_REQUEST));
    expect(payload).toMatchObject({ statusCode: 400, message: 'plain text', errors: undefined });
  });

  it('giữ serviceName của lỗi được chuyển tiếp từ dịch vụ phía sau', async () => {
    const payload = await rpcPayload(
      new BadRequestException({ message: 'bad', serviceName: 'user' }),
    );
    expect(payload).toMatchObject({ serviceName: 'user' });
  });

  it('gắn tên dịch vụ của mình khi lỗi không kèm tên nào', async () => {
    const payload = await rpcPayload(new BadRequestException('bad'));
    expect(payload).toMatchObject({ serviceName: 'third-service' });
  });

  it('che thông điệp Error bằng câu chung chung với lỗi không phải HTTP', async () => {
    const payload = await rpcPayload(new Error('oops'));
    expect(payload).toMatchObject({
      statusCode: 500,
      message: 'Internal server error',
      serviceName: 'third-service',
    });
  });

  it('trả 500 kèm thông điệp chung khi giá trị ném ra không phải Error', async () => {
    const payload = await rpcPayload('weird');
    expect(payload).toMatchObject({ statusCode: 500, message: 'Internal server error' });
  });
});

describe('HttpExceptionFilter — chuỗi giá trị dự phòng', () => {
  it('trả 500 khi exception không có phương thức getStatus', () => {
    const exception = { getResponse: () => 'x', message: 'x' };
    const { host, response } = makeHost();
    new HttpExceptionFilter().catch(exception as unknown as HttpException, host);
    expect(response.status).toHaveBeenCalledWith(500);
  });

  it('dùng thông điệp chung khi body null và thông điệp exception cũng rỗng', () => {
    const exception = { getStatus: () => 500, getResponse: () => null, message: '', stack: 's' };
    const { host, response } = makeHost();
    new HttpExceptionFilter().catch(exception as unknown as HttpException, host);
    expect(response.json.mock.calls[0][0].message).toBe('Internal server error');
  });

  it('dùng thông điệp chung khi cả body object lẫn exception đều thiếu message', () => {
    const exception = { getStatus: () => 400, getResponse: () => ({ code: 'X' }), message: '' };
    const { host, response } = makeHost();
    new HttpExceptionFilter().catch(exception as unknown as HttpException, host);
    expect(response.json.mock.calls[0][0].message).toBe('Internal server error');
  });
});

describe('RpcExceptionFilter — thông điệp dự phòng', () => {
  it('dùng thông điệp của exception khi body object không có message', async () => {
    const exception = new HttpException({ code: 'X' }, HttpStatus.BAD_REQUEST);
    const payload = await rpcPayload(exception);
    expect(payload).toMatchObject({ message: exception.message });
  });
});
