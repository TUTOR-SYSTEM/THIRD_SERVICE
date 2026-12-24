import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { UploadService } from 'src/features/uploads/upload.service';
import type { MulterFile } from 'src/features/uploads/upload.interface';

const makeConfig = (values: Record<string, string | undefined>) =>
  ({
    get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback),
  }) as unknown as ConfigService;

const makeS3 = () => {
  const send = jest.fn().mockResolvedValue({});
  return { s3: { send } as unknown as S3Client, send };
};

const pngBuffer = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#336699' } })
    .png()
    .toBuffer();

const file = (overrides: Partial<MulterFile>): MulterFile => ({
  fieldname: 'file',
  originalname: 'a.txt',
  encoding: '7bit',
  mimetype: 'text/plain',
  size: 3,
  buffer: Buffer.from('abc'),
  ...overrides,
});

// uuid@14 is ESM-only and jest's CJS transform can't load it; the key format is what matters here.
jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

const PUBLIC_URL = 'https://cdn.tutor.dev';

describe('UploadService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const config = makeConfig({
    CLOUDFLARE_R2_BUCKET: 'tutor-bucket',
    CLOUDFLARE_R2_PUBLIC_URL: PUBLIC_URL,
  });

  describe('onModuleInit (kiểm tra sức khoẻ R2)', () => {
    it('ghi rồi xoá một đối tượng thăm dò khi R2 truy cập được', async () => {
      const { s3, send } = makeS3();
      await new UploadService(s3, config).onModuleInit();

      expect(send).toHaveBeenCalledTimes(2);
      const [put, del] = send.mock.calls.map((c) => c[0]);
      expect(put).toBeInstanceOf(PutObjectCommand);
      expect(del).toBeInstanceOf(DeleteObjectCommand);
      expect(put.input.Bucket).toBe('tutor-bucket');
      expect(put.input.Key).toMatch(/^healthcheck-\d+\.tmp$/);
      expect(del.input.Key).toBe(put.input.Key);
    });

    it('ghi log và không ném lỗi khi chưa cấu hình R2 (client null)', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn');
      await expect(new UploadService(null, config).onModuleInit()).resolves.toBeUndefined();
      expect(String(warn.mock.calls[0][0])).toContain('not configured');
    });

    it('ghi đúng tên, thông điệp, mã lỗi kèm gợi ý khi HTTP 403, không ném lỗi', async () => {
      const { s3, send } = makeS3();
      send.mockRejectedValue(
        Object.assign(new Error('denied'), {
          name: 'AccessDenied',
          $metadata: { httpStatusCode: 403 },
        }),
      );
      const error = jest.spyOn(Logger.prototype, 'error');

      await expect(new UploadService(s3, config).onModuleInit()).resolves.toBeUndefined();
      const line = String(error.mock.calls[0][0]);
      expect(line).toContain('AccessDenied');
      expect(line).toContain('denied');
      expect(line).toContain('status=403');
      expect(line).toContain('same account');
    });

    it('ghi tên và mã lỗi cho các lỗi khác mà không ném lỗi', async () => {
      const { s3, send } = makeS3();
      send.mockRejectedValue(
        Object.assign(new Error('timeout'), {
          name: 'TimeoutError',
          $metadata: { httpStatusCode: 500 },
        }),
      );
      const error = jest.spyOn(Logger.prototype, 'error');

      await expect(new UploadService(s3, config).onModuleInit()).resolves.toBeUndefined();
      expect(String(error.mock.calls[0][0])).toContain('TimeoutError');
      expect(String(error.mock.calls[0][0])).toContain('status=500');
    });
  });

  describe('upload', () => {
    it('mã hoá lại ảnh sang JPEG, giới hạn 1920px và lưu dạng image/jpeg', async () => {
      const { s3, send } = makeS3();
      const service = new UploadService(s3, config);
      const original = await pngBuffer(3000, 1000);

      const result = await service.upload(
        file({ originalname: 'photo.png', mimetype: 'image/png', buffer: original }),
        'avatars',
      );

      const put = send.mock.calls[0][0];
      expect(put.input.Key).toMatch(/^avatars\/test-uuid\.jpg$/);
      expect(put.input.ContentType).toBe('image/jpeg');
      const meta = await sharp(put.input.Body).metadata();
      expect(meta.format).toBe('jpeg');
      expect(meta.width).toBe(1920);
      expect(result).toEqual({
        url: `${PUBLIC_URL}/${put.input.Key}`,
        key: put.input.Key,
        size: put.input.Body.length,
        mimetype: 'image/jpeg',
      });
    });

    it.each(['png', 'webp'] as const)(
      'đổ nền trắng cho vùng trong suốt của ảnh %s',
      async (format) => {
        const { s3, send } = makeS3();
        const transparent = await sharp({
          create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
        })
          .toFormat(format)
          .toBuffer();

        await new UploadService(s3, config).upload(
          file({ originalname: `a.${format}`, mimetype: `image/${format}`, buffer: transparent }),
          'avatars',
        );

        const pixels = await sharp(send.mock.calls[0][0].input.Body).raw().toBuffer();
        expect([...pixels.subarray(0, 3)]).toEqual([255, 255, 255]);
      },
    );

    it('không phóng to ảnh nhỏ hơn giới hạn', async () => {
      const { s3, send } = makeS3();
      const small = await pngBuffer(200, 100);

      await new UploadService(s3, config).upload(
        file({ originalname: 'x.png', mimetype: 'image/png', buffer: small }),
      );

      const meta = await sharp(send.mock.calls[0][0].input.Body).metadata();
      expect(meta.width).toBe(200);
      expect(meta.height).toBe(100);
    });

    it('lưu tệp không phải ảnh đúng từng byte, giữ phần mở rộng và mimetype gốc', async () => {
      const { s3, send } = makeS3();
      const buffer = Buffer.from('%PDF-1.4 hello');

      const result = await new UploadService(s3, config).upload(
        file({ originalname: 'report.final.pdf', mimetype: 'application/pdf', buffer }),
      );

      const put = send.mock.calls[0][0];
      expect(put.input.Key).toMatch(/^uploads\/test-uuid\.pdf$/);
      expect(put.input.Body).toBe(buffer);
      expect(put.input.ContentType).toBe('application/pdf');
      expect(result.mimetype).toBe('application/pdf');
      expect(result.size).toBe(buffer.length);
    });

    it('từ chối tệp không có phần mở rộng (ngoài whitelist) với 400', async () => {
      const { s3, send } = makeS3();

      await expect(
        new UploadService(s3, config).upload(
          file({ originalname: 'README', mimetype: 'application/octet-stream' }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(send).not.toHaveBeenCalled();
    });

    it('từ chối với 503 khi chưa cấu hình S3 client', async () => {
      await expect(new UploadService(null, config).upload(file({}))).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('truyền tiếp lỗi ghi S3 cho bên gọi', async () => {
      const { s3, send } = makeS3();
      send.mockRejectedValue(new Error('SlowDown'));

      await expect(new UploadService(s3, config).upload(file({}))).rejects.toThrow('SlowDown');
    });
  });

  describe('uploadMultiple', () => {
    it('tải mọi tệp và trả mỗi tệp một kết quả theo đúng thứ tự', async () => {
      const { s3, send } = makeS3();
      const service = new UploadService(s3, config);

      const results = await service.uploadMultiple(
        [file({ originalname: 'a.txt' }), file({ originalname: 'b.txt' })],
        'docs',
      );

      expect(results).toHaveLength(2);
      expect(results.map((r) => r.key.split('/')[0])).toEqual(['docs', 'docs']);
      expect(send).toHaveBeenCalledTimes(2);
    });

    it('từ chối cả lô nếu có một tệp lỗi', async () => {
      const { s3, send } = makeS3();
      send.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('partial failure'));

      await expect(
        new UploadService(s3, config).uploadMultiple([file({}), file({})]),
      ).rejects.toThrow('partial failure');
    });
  });

  describe('getPublicUrl', () => {
    it('ghép URL công khai đã cấu hình với khoá đối tượng', () => {
      expect(new UploadService(null, config).getPublicUrl('uploads/x.jpg')).toBe(
        `${PUBLIC_URL}/uploads/x.jpg`,
      );
    });
  });

  describe('download', () => {
    it('trả stream đối tượng kèm content type và độ dài', async () => {
      const { s3, send } = makeS3();
      const body = { pipe: jest.fn() };
      send.mockResolvedValue({ Body: body, ContentType: 'image/jpeg', ContentLength: 42 });

      const result = await new UploadService(s3, config).download('uploads/x.jpg');

      expect(send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand);
      expect(send.mock.calls[0][0].input).toEqual({ Bucket: 'tutor-bucket', Key: 'uploads/x.jpg' });
      expect(result).toEqual({ stream: body, contentType: 'image/jpeg', contentLength: 42 });
    });

    it('mặc định content type là application/octet-stream khi R2 không trả về', async () => {
      const { s3, send } = makeS3();
      send.mockResolvedValue({ Body: {} });

      const result = await new UploadService(s3, config).download('uploads/k.bin');

      expect(result.contentType).toBe('application/octet-stream');
      expect(result.contentLength).toBeUndefined();
    });

    it('truyền tiếp NoSuchKey để tầng HTTP đổi thành 404', async () => {
      const { s3, send } = makeS3();
      send.mockRejectedValue(Object.assign(new Error('missing'), { name: 'NoSuchKey' }));

      await expect(new UploadService(s3, config).download('uploads/gone')).rejects.toMatchObject({
        name: 'NoSuchKey',
      });
    });

    it('từ chối khi chưa cấu hình S3 client', async () => {
      await expect(new UploadService(null, config).download('uploads/k')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });
  });

  describe('delete', () => {
    it('kiểm tra đối tượng tồn tại (HeadObject) rồi gửi DeleteObject đúng khoá', async () => {
      const { s3, send } = makeS3();

      await new UploadService(s3, config).delete('uploads/x.jpg');

      expect(send.mock.calls[0][0]).toBeInstanceOf(HeadObjectCommand);
      expect(send.mock.calls[1][0]).toBeInstanceOf(DeleteObjectCommand);
      expect(send.mock.calls[1][0].input).toEqual({ Bucket: 'tutor-bucket', Key: 'uploads/x.jpg' });
    });

    it('ném NotFound (404) và không xoá khi khoá không tồn tại', async () => {
      const { s3, send } = makeS3();
      send.mockRejectedValueOnce(
        Object.assign(new Error('nope'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } }),
      );

      await expect(
        new UploadService(s3, config).delete('uploads/missing.jpg'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0]).toBeInstanceOf(HeadObjectCommand);
    });

    it('từ chối khi chưa cấu hình S3 client', async () => {
      await expect(new UploadService(null, config).delete('uploads/k')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });
  });

  it('mặc định bucket là "tutor" khi chưa đặt CLOUDFLARE_R2_BUCKET', async () => {
    const { s3, send } = makeS3();

    await new UploadService(s3, makeConfig({})).delete('uploads/k');

    expect(send.mock.calls[1][0].input.Bucket).toBe('tutor');
  });
});
