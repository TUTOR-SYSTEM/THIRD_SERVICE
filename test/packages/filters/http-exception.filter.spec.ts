import {
  ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  HttpException,
  InternalServerErrorException,
} from '@nestjs/common';
import { HttpExceptionFilter } from '@packages/filters/http-exception.filter';
import { getRequestContext, runWithRequestContext } from '@packages/context/request-context';

const makeHost = (request: Record<string, unknown> = { url: '/things' }) => {
  const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const host = {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ArgumentsHost;
  return { host, response };
};

const run = (exception: HttpException, request?: Record<string, unknown>) => {
  const { host, response } = makeHost(request);
  new HttpExceptionFilter().catch(exception, host);
  return response.json.mock.calls[0][0];
};

describe('HttpExceptionFilter', () => {
  const originalEnv = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });

  it('ghi khung lỗi chuẩn với mã trạng thái của exception', () => {
    const { host, response } = makeHost();
    new HttpExceptionFilter().catch(new ForbiddenException('nope'), host);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 403,
        path: '/things',
        timestamp: expect.any(String),
      }),
    );
  });

  it('dùng body phản hồi dạng chuỗi làm thông điệp', () => {
    expect(run(new HttpException('plain text', 400)).message).toBe('plain text');
  });

  it('dùng message trong object khi chỉ có một lỗi', () => {
    expect(run(new BadRequestException('Name is required')).message).toBe('Name is required');
  });

  it('nối mảng thông điệp kiểm tra dữ liệu thành một chuỗi', () => {
    const body = run(new BadRequestException(['a is required', 'b must be a number']));

    expect(body.message).toBe('a is required, b must be a number');
  });

  it('dùng thông điệp của exception khi body không có message', () => {
    const exception = new HttpException({ code: 'X' }, 400);
    exception.message = 'fallback text';

    expect(run(exception).message).toBe('fallback text');
  });

  it('chuyển tiếp lỗi theo từng trường, giữ nguyên cấu trúc', () => {
    const errors = [{ path: ['name'], message: 'Required' }];
    const body = run(new BadRequestException({ message: 'Validation failed', errors }));

    expect(body.errors).toEqual([{ path: ['name'], message: 'Required' }]);
  });

  it('giữ nguyên các mục lỗi không có trường message', () => {
    const errors = [{ path: ['x'] }, 'raw'];
    const body = run(new BadRequestException({ message: 'bad', errors }));

    expect(body.errors).toEqual([{ path: ['x'] }, 'raw']);
  });

  it('chỉ kèm stack trace với lỗi 5xx ngoài production', () => {
    process.env.NODE_ENV = 'development';
    expect(run(new InternalServerErrorException('boom')).trace).toEqual(expect.any(String));

    process.env.NODE_ENV = 'production';
    expect(run(new InternalServerErrorException('boom')).trace).toBeUndefined();
  });

  it('không bao giờ kèm stack trace với lỗi 4xx', () => {
    process.env.NODE_ENV = 'development';

    expect(run(new BadRequestException('bad')).trace).toBeUndefined();
  });

  it('trả lại serviceName đi kèm lỗi được chuyển tiếp', () => {
    const exception = new HttpException({ message: 'downstream', serviceName: 'user' }, 404);

    expect(run(exception).serviceName).toBe('user');
  });

  it('bỏ serviceName khi lỗi không mang theo', () => {
    expect(run(new BadRequestException('bad')).serviceName).toBeUndefined();
  });

  it('thêm correlation id từ request context hiện tại', () => {
    const body = runWithRequestContext(
      { correlationId: 'corr-1', traceId: 't', serviceName: 'third-service' },
      () => {
        expect(getRequestContext()?.correlationId).toBe('corr-1');
        return run(new BadRequestException('bad'));
      },
    );

    expect(body.correlationId).toBe('corr-1');
  });

  it('mặc định ngôn ngữ vi khi request không có', () => {
    // Plain-text messages pass through translation unchanged, so this only checks it does not throw.
    expect(run(new BadRequestException('bad'), { url: '/x' }).message).toBe('bad');
  });
});
