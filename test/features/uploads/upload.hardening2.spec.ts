import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UploadService } from 'src/features/uploads/upload.service';

jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

const config = {
  get: (key: string, fallback?: string) =>
    key === 'CLOUDFLARE_R2_PUBLIC_URL' ? 'https://cdn.test' : fallback,
} as unknown as ConfigService;
const file = (originalname: unknown, buffer: Buffer) =>
  ({ originalname, mimetype: 'application/octet-stream', buffer, size: buffer.length }) as never;

describe('Gia cố UploadService', () => {
  const send = jest.fn().mockResolvedValue({});
  const service = new UploadService({ send } as never, config);
  beforeEach(() => send.mockClear());

  it('từ chối tài liệu có byte không khớp phần mở rộng', async () => {
    await expect(
      service.upload(file('evil.pdf', Buffer.from('MZ\x90 exe'))),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(send).not.toHaveBeenCalled();
  });

  it('từ chối khi thiếu originalname với 400 thay vì TypeError', async () => {
    await expect(service.upload(file(undefined, Buffer.from('%PDF')))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('từ chối tệp txt chứa byte NUL', async () => {
    await expect(
      service.upload(file('a.txt', Buffer.from([0x61, 0x00, 0x62]))),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
