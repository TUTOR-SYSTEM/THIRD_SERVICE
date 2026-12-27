import {
  BadRequestException,
  ForbiddenException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { UploadService } from 'src/features/uploads/upload.service';
import { UploadRpcController } from 'src/features/uploads/upload.rpc.controller';
import { MAX_UPLOAD_BYTES } from 'src/features/uploads/upload.constant';
import type { MulterFile } from 'src/features/uploads/upload.interface';

jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

const config = (values: Record<string, string> = {}) =>
  ({
    get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback),
  }) as unknown as ConfigService;
const PUBLIC = { CLOUDFLARE_R2_PUBLIC_URL: 'https://cdn.tutor.dev//' };

const file = (originalname: string, buffer: Buffer): MulterFile => ({
  fieldname: 'file',
  originalname,
  encoding: '7bit',
  mimetype: 'application/octet-stream',
  size: buffer.length,
  buffer,
});

describe('UploadService (bổ sung)', () => {
  const send = jest.fn();
  const s3 = { send } as unknown as S3Client;

  beforeEach(() => {
    send.mockReset().mockResolvedValue({});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['a.doc', [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]],
    ['a.mp3', [0x49, 0x44, 0x33, 0x00]],
    ['a.mp3', [0xff, 0xfb, 0x00, 0x00]],
    ['a.mp4', [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0, 0]],
    ['a.zip', [0x50, 0x4b, 0x03, 0x04]],
  ])('chấp nhận %s khi chữ ký tệp khớp (%j)', async (name, bytes) => {
    const service = new UploadService(s3, config(PUBLIC));
    await expect(service.upload(file(name, Buffer.from(bytes)))).resolves.toMatchObject({
      url: expect.stringMatching(/^https:\/\/cdn\.tutor\.dev\/uploads\//),
    });
  });

  it.each(['a.doc', 'a.mp3', 'a.mp4'])('từ chối %s khi nội dung không khớp đuôi', async (name) => {
    const service = new UploadService(s3, config(PUBLIC));
    await expect(service.upload(file(name, Buffer.from('xin chao')))).rejects.toThrow(
      BadRequestException,
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('báo 503 khi thiếu CLOUDFLARE_R2_PUBLIC_URL', () => {
    expect(() => new UploadService(s3, config()).getPublicUrl('uploads/a')).toThrow(
      ServiceUnavailableException,
    );
  });

  it('xếp hàng khi quá 4 ảnh được giải mã cùng lúc và vẫn xử lý hết', async () => {
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } })
      .png()
      .toBuffer();
    const service = new UploadService(s3, config(PUBLIC));

    const results = await Promise.all(
      Array.from({ length: 7 }, (_, i) => service.upload(file(`${i}.png`, png))),
    );

    expect(results).toHaveLength(7);
    expect(send).toHaveBeenCalledTimes(7);
  });

  it('ownerOf trả về chủ sở hữu, hoặc null khi không có metadata', async () => {
    const service = new UploadService(s3, config());
    send.mockResolvedValueOnce({ Metadata: { 'owner-id': 'u1' } });

    await expect(service.ownerOf('uploads/a.pdf')).resolves.toBe('u1');
    await expect(service.ownerOf('uploads/a.pdf')).resolves.toBeNull();
  });

  it('giữ nguyên lỗi S3 khác "không tìm thấy"', async () => {
    send.mockRejectedValue(Object.assign(new Error('AccessDenied'), { name: 'AccessDenied' }));
    await expect(new UploadService(s3, config()).ownerOf('uploads/a.pdf')).rejects.toThrow(
      'AccessDenied',
    );
  });

  it('dùng octet-stream khi đối tượng không có ContentType', async () => {
    send.mockResolvedValue({ Metadata: { 'owner-id': 'u1' } });

    await expect(
      new UploadService(s3, config()).assertDownloadable('uploads/a b.bin', {
        userId: 'u1',
        role: 'TUTOR',
      }),
    ).resolves.toMatchObject({ contentType: 'application/octet-stream', filename: 'a_b.bin' });
  });

  it('uploadMultiple từ chối danh sách rỗng', async () => {
    await expect(new UploadService(s3, config()).uploadMultiple([])).rejects.toThrow(
      BadRequestException,
    );
  });
});

describe('UploadRpcController (bổ sung)', () => {
  const service = {
    ownerOf: jest.fn(),
    delete: jest.fn(),
    upload: jest.fn(),
    assertUploaderRole: jest.fn(),
    consumeUploadQuota: jest.fn(),
  };
  const controller = new UploadRpcController(service as never);

  beforeEach(() => jest.clearAllMocks());

  it('upload.owner trả về { owner }', async () => {
    service.ownerOf.mockResolvedValue('u1');
    await expect(controller.owner({ key: 'uploads/a' })).resolves.toEqual({ owner: 'u1' });
  });

  it.each(['PARENT', undefined])('upload.delete từ chối role %s', async (role) => {
    await expect(controller.del({ key: 'uploads/a', role })).rejects.toThrow(ForbiddenException);
    expect(service.delete).not.toHaveBeenCalled();
  });

  it.each([
    ['chuỗi base64', 'A'.repeat(Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 8)],
    ['mảng byte', { type: 'Buffer', data: new Array(MAX_UPLOAD_BYTES + 1).fill(0) }],
  ])('từ chối %s quá lớn trước khi phân tích', async (_label, buffer) => {
    await expect(
      controller.upload({
        file: { originalname: 'a.txt', buffer } as never,
        userId: 'u1',
        role: 'TUTOR',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(service.upload).not.toHaveBeenCalled();
  });
});

describe('upload.delete của TUTOR (L2)', () => {
  it('đi qua deleteOwned, không dùng quyền xoá mọi file', async () => {
    const service = { delete: jest.fn(), deleteOwned: jest.fn() };
    const controller = new UploadRpcController(service as never);
    await controller.del({ key: 'uploads/a', userId: 't1', role: 'TUTOR' });
    expect(service.deleteOwned).toHaveBeenCalledWith('uploads/a', { userId: 't1', role: 'TUTOR' });
    expect(service.delete).not.toHaveBeenCalled();
  });
});
