import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PassThrough, Readable, Writable } from 'stream';
import { IS_PUBLIC_KEY } from '@packages/decorators/public.decorator';
import { UploadController } from 'src/features/uploads/upload.controller';
import { UploadService } from 'src/features/uploads/upload.service';

type FakeRes = Writable & { setHeader: jest.Mock; headers: Record<string, unknown> };

// A real Writable, because the controller uses `stream.pipeline` (which needs a stream).
const fakeRes = (): FakeRes => {
  const headers: Record<string, unknown> = {};
  const res = new Writable({ write: (_chunk, _enc, cb) => cb() }) as FakeRes;
  res.headers = headers;
  res.setHeader = jest.fn((name: string, value: unknown) => {
    headers[name] = value;
  });
  return res;
};

const realRes = () => {
  const res: any = new PassThrough();
  res.headers = {} as Record<string, unknown>;
  res.setHeader = jest.fn((n: string, v: unknown) => {
    res.headers[n] = v;
  });
  res.resume();
  return res;
};

// uuid@14 is ESM-only; the controller specs never assert on keys.
jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

const TUTOR = { id: 'tutor-1', role: 'TUTOR', email: 't@x.y', typ: 'access', sid: 's' } as never;
const STUDENT = { id: 'stu-1', role: 'STUDENT', email: 's@x.y', typ: 'access', sid: 's' } as never;
const PARENT = { id: 'par-1', role: 'PARENT', email: 'p@x.y', typ: 'access', sid: 's' } as never;

describe('UploadController (HTTP)', () => {
  const service = {
    assertUploaderRole: UploadService.prototype.assertUploaderRole,
    folderFor: UploadService.prototype.folderFor,
    consumeUploadQuota: jest.fn().mockResolvedValue(undefined),
    upload: jest.fn(),
    uploadMultiple: jest.fn(),
    assertDownloadable: jest.fn().mockResolvedValue({ contentType: 'x', filename: 'x' }),
    download: jest.fn(),
    delete: jest.fn(),
    deleteOwned: jest.fn().mockResolvedValue(undefined),
  };
  const controller = new UploadController(service as unknown as UploadService);

  beforeEach(() => jest.clearAllMocks());

  it('mọi route upload đều cần JWT (không route nào @Public; gateway gọi qua RMQ)', () => {
    const reflector = new Reflector();
    for (const handler of [
      UploadController.prototype.upload,
      UploadController.prototype.uploadMultiple,
      UploadController.prototype.download,
      UploadController.prototype.delete,
    ]) {
      expect(reflector.get<boolean>(IS_PUBLIC_KEY, handler)).toBeUndefined();
    }
  });

  it('upload chuyển tệp multer cho service kèm người tải lên làm chủ sở hữu', async () => {
    const file = {
      originalname: 'a.png',
      mimetype: 'image/png',
      buffer: Buffer.from('x'),
      size: 1,
      fieldname: 'file',
      encoding: '7bit',
    };
    service.upload.mockResolvedValue({ key: 'k' });

    await expect(controller.upload(TUTOR, file)).resolves.toEqual({ key: 'k' });
    expect(service.upload).toHaveBeenCalledWith(file, 'uploads', 'tutor-1');
  });

  it('lưu tệp của STUDENT vào submissions/, giống luồng RPC', async () => {
    const file = { originalname: 'b.pdf', buffer: Buffer.from('x') } as never;
    service.upload.mockResolvedValue({ key: 'k' });
    service.uploadMultiple.mockResolvedValue([{ key: 'k' }]);

    await controller.upload(STUDENT, file);
    expect(service.upload).toHaveBeenCalledWith(file, 'submissions', 'stu-1');
    await controller.uploadMultiple(STUDENT, [file]);
    expect(service.uploadMultiple).toHaveBeenCalledWith([file], 'submissions', 'stu-1');
  });

  it('upload từ chối PARENT trước khi lưu bất kỳ byte nào', async () => {
    await expect(controller.upload(PARENT, {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.upload).not.toHaveBeenCalled();
  });

  it('uploadMultiple chuyển danh sách tệp và tính hạn mức theo từng tệp', async () => {
    service.uploadMultiple.mockResolvedValue([{ key: 'a' }]);

    await expect(
      controller.uploadMultiple(TUTOR, [{ originalname: 'a' } as never]),
    ).resolves.toEqual([{ key: 'a' }]);
    expect(service.consumeUploadQuota).toHaveBeenCalledWith('tutor-1', 1);
    expect(service.uploadMultiple).toHaveBeenCalledWith(
      [{ originalname: 'a' }],
      'uploads',
      'tutor-1',
    );
  });

  it('download từ chối khi thiếu khoá với 400 trước khi chạm R2', async () => {
    await expect(controller.download(TUTOR, '', fakeRes() as never)).rejects.toThrow(
      BadRequestException,
    );
    expect(service.download).not.toHaveBeenCalled();
  });

  it('download kiểm tra quyền sở hữu trước rồi stream đối tượng với đúng header', async () => {
    const stream = Readable.from([Buffer.from('imgdata9')]);
    service.download.mockResolvedValue({ stream, contentType: 'image/jpeg', contentLength: 9 });
    const res = realRes();

    await controller.download(TUTOR, 'uploads/photo.jpg', res as never);
    await new Promise((r) => setTimeout(r, 10));

    expect(service.assertDownloadable).toHaveBeenCalledWith('uploads/photo.jpg', {
      userId: 'tutor-1',
      role: 'TUTOR',
    });
    expect(res.headers).toEqual({
      'Content-Type': 'image/jpeg',
      'Content-Disposition': 'attachment; filename="photo.jpg"',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': 9,
    });
  });

  it('download không mở đối tượng khi người gọi không phải chủ sở hữu', async () => {
    service.assertDownloadable.mockRejectedValueOnce(new ForbiddenException('PERMISSION_DENIED'));

    await expect(
      controller.download(STUDENT, 'uploads/photo.jpg', fakeRes() as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.download).not.toHaveBeenCalled();
  });

  it('download làm sạch tên tệp dùng trong Content-Disposition', async () => {
    service.download.mockResolvedValue({ stream: Readable.from([]), contentType: 'text/plain' });
    const res = fakeRes();

    await controller.download(TUTOR, 'uploads/we"ird\r\nname.txt', res as never);

    expect(res.headers['Content-Disposition']).toBe('attachment; filename="we_ird__name.txt"');
  });

  it('download bỏ Content-Length khi R2 không trả về', async () => {
    const stream = Readable.from([Buffer.from('x')]);
    service.download.mockResolvedValue({ stream, contentType: 'application/pdf' });
    const res = realRes();

    await controller.download(TUTOR, 'uploads/k.pdf', res as never);
    await new Promise((r) => setTimeout(r, 10));

    expect(res.headers).not.toHaveProperty('Content-Length');
  });

  it.each(['NoSuchKey', 'NotFound'])('đổi lỗi R2 %s thành NotFoundException 404', async (name) => {
    service.download.mockRejectedValue(Object.assign(new Error('x'), { name }));

    await expect(
      controller.download(TUTOR, 'uploads/missing.jpg', fakeRes() as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('ném lại nguyên vẹn lỗi tải xuống không lường trước', async () => {
    service.download.mockRejectedValue(new Error('network down'));

    await expect(controller.download(TUTOR, 'uploads/k', fakeRes() as never)).rejects.toThrow(
      'network down',
    );
  });

  it('delete chuyển khoá và danh tính người gọi cho service có kiểm tra quyền sở hữu', async () => {
    service.deleteOwned.mockClear();

    await controller.delete({ id: 'user-1', role: 'TUTOR' } as never, 'uploads%2Fx.jpg');

    expect(service.deleteOwned).toHaveBeenCalledWith('uploads%2Fx.jpg', {
      userId: 'user-1',
      role: 'TUTOR',
    });
  });
});
