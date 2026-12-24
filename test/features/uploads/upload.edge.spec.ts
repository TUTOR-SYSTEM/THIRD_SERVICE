import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { UploadController } from 'src/features/uploads/upload.controller';
import { UploadService } from 'src/features/uploads/upload.service';
import { IS_PUBLIC_KEY } from '@packages/decorators';

jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

const config = {
  get: (key: string, fallback?: string) =>
    key === 'CLOUDFLARE_R2_PUBLIC_URL' ? 'https://cdn.test' : fallback,
} as unknown as ConfigService;

const file = (originalname: string, mimetype: string, buffer = Buffer.from('data')) =>
  ({ originalname, mimetype, buffer, size: buffer.length }) as never;

const pngBuffer = () =>
  sharp({ create: { width: 4, height: 4, channels: 3, background: '#ffffff' } })
    .png()
    .toBuffer();

describe('UploadService — trường hợp biên của khoá và mimetype', () => {
  const send = jest.fn().mockResolvedValue({});
  const service = new UploadService({ send } as never, config);

  beforeEach(() => send.mockClear());

  it('từ chối tệp không có phần mở rộng (ngoài whitelist) với 400', async () => {
    await expect(service.upload(file('README', 'application/octet-stream'))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('giữ nguyên phần mở rộng gốc với tệp không phải ảnh', async () => {
    const res = await service.upload(
      file('notes.final.pdf', 'application/pdf', Buffer.from('%PDF-1.4')),
      'docs',
    );
    expect(res.key).toMatch(/^docs\/test-uuid\.pdf$/);
    expect(res.url).toBe(`https://cdn.test/${res.key}`);
  });

  it('mã hoá lại ảnh sang JPEG và báo image/jpeg', async () => {
    const res = await service.upload(file('photo.png', 'image/png', await pngBuffer()));
    expect(res.key.endsWith('.jpg')).toBe(true);
    expect(res.mimetype).toBe('image/jpeg');
    const sent = send.mock.calls[0][0].input;
    expect(sent.ContentType).toBe('image/jpeg');
    expect(sent.Body.subarray(0, 2).toString('hex')).toBe('ffd8');
  });

  // BUG (expected to fail): the extension is taken verbatim from originalname, so a name
  // containing "/" puts extra path segments into the object key.
  it.failing('không cho tên tệp gốc chèn "/" vào khoá đối tượng', async () => {
    const res = await service.upload(file('evil.j/pg', 'application/octet-stream'));
    expect(res.key.split('/')).toHaveLength(2);
  });
});

describe('UploadController — metadata kiểm soát truy cập', () => {
  const isPublic = (handler: object) => Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true;

  it('POST /upload yêu cầu xác thực', () => {
    expect(isPublic(UploadController.prototype.upload)).toBe(false);
    expect(isPublic(UploadController.prototype.uploadMultiple)).toBe(false);
  });

  it('DELETE /upload/:key yêu cầu xác thực', () => {
    expect(isPublic(UploadController.prototype.delete)).toBe(false);
  });

  it('GET /upload/download yêu cầu xác thực', () => {
    expect(isPublic(UploadController.prototype.download)).toBe(false);
  });
});
