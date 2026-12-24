import { ArgumentsHost, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { RpcExceptionFilter, RpcErrorPayload } from '@packages/filters/rpc-exception.filter';

const host = {} as ArgumentsHost;

const toPayload = (exception: unknown): Promise<RpcErrorPayload> =>
  new Promise((resolve, reject) => {
    new RpcExceptionFilter().catch(exception, host).subscribe({
      next: () => reject(new Error('expected an error observable')),
      error: resolve,
    });
  });

describe('RpcExceptionFilter', () => {
  it('đổi HttpException thành payload tuần tự hoá được với đúng mã và thông điệp', async () => {
    const payload = await toPayload(new BadRequestException('Name is required'));

    expect(payload).toEqual({
      statusCode: 400,
      message: 'Name is required',
      errors: undefined,
      serviceName: 'third-service',
    });
  });

  it('giữ mảng thông điệp kiểm tra dữ liệu và lỗi theo trường', async () => {
    const errors = [{ path: ['x'], message: 'bad' }];
    const payload = await toPayload(new BadRequestException({ message: ['x is bad'], errors }));

    expect(payload.message).toEqual(['x is bad']);
    expect(payload.errors).toEqual(errors);
  });

  it('dùng thông điệp của exception khi body phản hồi là chuỗi thuần', async () => {
    const payload = await toPayload(new HttpException('plain', HttpStatus.CONFLICT));

    expect(payload.statusCode).toBe(409);
    expect(payload.message).toBe('plain');
  });

  it('giữ serviceName gốc khi chuyển tiếp lỗi của dịch vụ khác', async () => {
    const payload = await toPayload(
      new HttpException({ message: 'not found', serviceName: 'user' }, 404),
    );

    expect(payload.serviceName).toBe('user');
  });

  it('bọc Error không phải HTTP thành 500 với thông điệp chung', async () => {
    const payload = await toPayload(new Error('db exploded'));

    expect(payload).toEqual({
      statusCode: 500,
      message: 'Internal server error',
      serviceName: 'third-service',
    });
  });

  it('dùng thông điệp chung cho giá trị ném ra không phải Error', async () => {
    const payload = await toPayload('weird');

    expect(payload).toEqual({
      statusCode: 500,
      message: 'Internal server error',
      serviceName: 'third-service',
    });
  });
});
