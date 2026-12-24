import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PATTERN_METADATA } from '@nestjs/microservices/constants';
import { UploadRpcController } from 'src/features/uploads/upload.rpc.controller';
import { UploadService } from 'src/features/uploads/upload.service';

// uuid@14 is ESM-only; the controller specs never assert on keys.
jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

const TUTOR = { userId: 'tutor-1', role: 'TUTOR' };

describe('UploadRpcController', () => {
  const service = {
    upload: jest.fn(),
    uploadMultiple: jest.fn(),
    presignDownload: jest.fn(),
    delete: jest.fn(),
    // Pure role check (uses no instance state), so the real implementation is safe to reuse.
    assertUploaderRole: UploadService.prototype.assertUploaderRole,
    folderFor: UploadService.prototype.folderFor,
    consumeUploadQuota: jest.fn().mockResolvedValue(undefined),
  };
  const controller = new UploadRpcController(service as unknown as UploadService);

  const rpcFile = (name: string, bytes: number[]) => ({
    fieldname: 'file',
    originalname: name,
    encoding: '7bit',
    mimetype: 'text/plain',
    size: bytes.length,
    buffer: { type: 'Buffer' as const, data: bytes },
  });

  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['upload.upload', 'upload'],
    ['upload.uploadMultiple', 'uploadMultiple'],
    ['upload.download', 'download'],
    ['upload.delete', 'del'],
  ])('gắn %s vào handler %s', (pattern, method) => {
    expect(
      Reflect.getMetadata(
        PATTERN_METADATA,
        UploadRpcController.prototype[method as keyof UploadRpcController],
      ),
    ).toEqual([pattern]);
  });

  it('dựng lại Buffer thật từ payload RMQ đã tuần tự hoá JSON và ghi nhận người tải lên', async () => {
    service.upload.mockResolvedValue({ key: 'k', url: 'u', size: 3, mimetype: 'text/plain' });

    await controller.upload({ file: rpcFile('a.txt', [97, 98, 99]), ...TUTOR });

    const [file, folder, owner] = service.upload.mock.calls[0];
    expect(Buffer.isBuffer(file.buffer)).toBe(true);
    expect(file.buffer.toString()).toBe('abc');
    expect(file.originalname).toBe('a.txt');
    expect(folder).toBe('uploads');
    expect(owner).toBe('tutor-1');
  });

  it('uploadMultiple chuyển đổi mọi tệp, truyền chủ sở hữu và trả kết quả', async () => {
    service.uploadMultiple.mockResolvedValue([{ key: 'a' }, { key: 'b' }]);

    const result = await controller.uploadMultiple({
      files: [rpcFile('a.txt', [1]), rpcFile('b.txt', [2])],
      ...TUTOR,
    });

    expect(result).toEqual([{ key: 'a' }, { key: 'b' }]);
    const [passed, , owner] = service.uploadMultiple.mock.calls[0];
    expect(passed.every((f: { buffer: unknown }) => Buffer.isBuffer(f.buffer))).toBe(true);
    expect(owner).toBe('tutor-1');
  });

  it('uploadMultiple từ chối quá MAX_UPLOAD_FILES (5) tệp', async () => {
    const files = Array.from({ length: 6 }, (_, i) => rpcFile(`f${i}.txt`, [1]));

    await expect(controller.uploadMultiple({ files, ...TUTOR })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(service.uploadMultiple).not.toHaveBeenCalled();
  });

  it.each([
    ['PARENT', 'upload'],
    [undefined, 'upload'],
  ])('upload từ chối role %s (chỉ ADMIN, TUTOR và STUDENT được tải lên)', async (role) => {
    await expect(
      controller.upload({ file: rpcFile('a.txt', [1]), userId: 'u', role: role as string }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.upload).not.toHaveBeenCalled();
  });

  it('từ chối lời gọi không có userId (fail closed)', async () => {
    await expect(
      controller.upload({ file: rpcFile('a.txt', [1]), role: 'ADMIN' } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.upload).not.toHaveBeenCalled();
  });

  it('download gọi presignDownload với danh tính người gọi và trả về dữ liệu đã ký', async () => {
    const presigned = {
      url: 'https://r2.example/signed',
      expiresIn: 300,
      contentType: 'text/plain',
      filename: 'notes.txt',
    };
    service.presignDownload.mockResolvedValue(presigned);

    await expect(controller.download({ key: 'uploads/2024/notes.txt', ...TUTOR })).resolves.toEqual(
      presigned,
    );
    expect(service.presignDownload).toHaveBeenCalledWith('uploads/2024/notes.txt', {
      ...TUTOR,
      authorized: false,
    });
  });

  it('download truyền tiếp lời từ chối của service (không sở hữu), không trả body', async () => {
    service.presignDownload.mockRejectedValue(new ForbiddenException('PERMISSION_DENIED'));

    await expect(controller.download({ key: 'uploads/x.pdf', ...TUTOR })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('delete chuyển khoá cho ADMIN và trả { ok, key } (không bao giờ trả rỗng)', async () => {
    service.delete.mockResolvedValue(undefined);

    await expect(controller.del({ key: 'uploads/x.jpg', role: 'ADMIN' })).resolves.toEqual({
      ok: true,
      key: 'uploads/x.jpg',
    });

    expect(service.delete).toHaveBeenCalledWith('uploads/x.jpg');
  });

  it('delete từ chối role không phải ADMIN hoặc bị thiếu mà không chạm R2 (TRD3-05)', async () => {
    await expect(controller.del({ key: 'uploads/x.jpg', role: 'STUDENT' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(controller.del({ key: 'uploads/x.jpg' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.delete).not.toHaveBeenCalled();
  });

  describe('kiểm tra payload tệp (Zod)', () => {
    it.each([
      ['a non-string mimetype', { ...rpcFile('a.txt', [1]), mimetype: 42 }],
      ['a missing file name', { ...rpcFile('a.txt', [1]), originalname: undefined }],
      ['a non-string file name', { ...rpcFile('a.txt', [1]), originalname: ['a'] }],
      ['no buffer at all', { ...rpcFile('a.txt', [1]), buffer: undefined }],
      ['bytes outside 0-255 in the legacy form', rpcFile('a.txt', [256])],
    ])('trả 400 (không phải 500) cho %s', async (_label, file) => {
      await expect(controller.upload({ file: file as never, ...TUTOR })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(service.upload).not.toHaveBeenCalled();
    });

    it('từ chối mảng byte kiểu cũ quá lớn trước khi giải mã', async () => {
      const big = { ...rpcFile('a.txt', [1]), buffer: { type: 'Buffer', data: { length: 0 } } };
      big.buffer.data = new Array(10 * 1024 * 1024 + 1).fill(0) as never;
      await expect(controller.upload({ file: big as never, ...TUTOR })).rejects.toThrow(
        'File exceeds',
      );
    });

    it('chấp nhận tệp không khai báo mimetype', async () => {
      service.upload.mockResolvedValue({ key: 'k' });
      const { mimetype: _m, ...noMime } = rpcFile('a.txt', [97]);
      await controller.upload({ file: noMime as never, ...TUTOR });
      expect(service.upload.mock.calls[0][0].mimetype).toBe('');
    });
  });
});
