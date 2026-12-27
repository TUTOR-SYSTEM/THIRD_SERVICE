import { ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { UploadService } from 'src/features/uploads/upload.service';
import { RedisService } from 'src/features/redis/redis.service';

jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));
jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn().mockResolvedValue('https://r2.example/signed?X=1'),
}));

const KEY = 'uploads/test-uuid.pdf';
const config = {
  get: (key: string, fallback?: string) =>
    key === 'CLOUDFLARE_R2_PUBLIC_URL' ? 'https://cdn.example' : (fallback ?? undefined),
} as unknown as ConfigService;
const tutor = { userId: 'tutor-1', role: 'TUTOR' };
const admin = { userId: 'admin-1', role: 'ADMIN' };
const student = { userId: 'stu-1', role: 'STUDENT' };

describe('Quyền sở hữu, presign và hạn mức của UploadService', () => {
  let s3: { send: jest.Mock };
  let redis: { incrByWithWindow: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    s3 = { send: jest.fn() };
    redis = { incrByWithWindow: jest.fn() };
  });

  const service = (withRedis = true) =>
    new UploadService(
      s3 as never,
      config,
      withRedis ? (redis as unknown as RedisService) : undefined,
    );

  describe('metadata chủ sở hữu khi tải lên', () => {
    it('lưu id người tải lên vào metadata của đối tượng', async () => {
      s3.send.mockResolvedValue({});
      await service().upload(
        {
          originalname: 'a.pdf',
          mimetype: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 abc'),
          size: 12,
        } as never,
        'uploads',
        'tutor-1',
      );
      const put = s3.send.mock.calls[0][0] as PutObjectCommand;
      expect(put.input.Metadata).toEqual({ 'owner-id': 'tutor-1' });
    });
  });

  describe('assertDownloadable', () => {
    it('cho chủ sở hữu đi qua và trả content type đã lưu', async () => {
      s3.send.mockResolvedValue({
        ContentType: 'application/pdf',
        ContentLength: 3,
        Metadata: { 'owner-id': 'tutor-1' },
      });
      await expect(service().assertDownloadable(KEY, tutor)).resolves.toMatchObject({
        contentType: 'application/pdf',
        filename: 'test-uuid.pdf',
      });
      expect(s3.send.mock.calls[0][0]).toBeInstanceOf(HeadObjectCommand);
    });

    it('cho ADMIN đọc mọi đối tượng', async () => {
      s3.send.mockResolvedValue({ Metadata: { 'owner-id': 'tutor-1' } });
      await expect(service().assertDownloadable(KEY, admin)).resolves.toBeDefined();
    });

    it('từ chối người không sở hữu', async () => {
      s3.send.mockResolvedValue({ Metadata: { 'owner-id': 'tutor-1' } });
      await expect(service().assertDownloadable(KEY, student)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('từ chối người không phải admin với đối tượng cũ không có chủ sở hữu (fail closed)', async () => {
      s3.send.mockResolvedValue({ Metadata: {} });
      await expect(service().assertDownloadable(KEY, tutor)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('đổi đối tượng không tồn tại thành 404', async () => {
      s3.send.mockRejectedValue(Object.assign(new Error('nf'), { name: 'NotFound' }));
      await expect(service().assertDownloadable(KEY, admin)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('từ chối khoá ngoài uploads/ trước khi gọi R2', async () => {
      await expect(service().assertDownloadable('../etc/passwd', admin)).rejects.toThrow(
        'Invalid file key',
      );
      expect(s3.send).not.toHaveBeenCalled();
    });
  });

  describe('presignDownload', () => {
    it('chỉ trả URL đã ký sau khi qua kiểm tra quyền sở hữu', async () => {
      s3.send.mockResolvedValue({
        ContentType: 'application/pdf',
        Metadata: { 'owner-id': 'tutor-1' },
      });

      const out = await service().presignDownload(KEY, tutor);

      expect(out).toEqual({
        url: 'https://r2.example/signed?X=1',
        expiresIn: 300,
        contentType: 'application/pdf',
        filename: 'test-uuid.pdf',
      });
      expect(getSignedUrl).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        expiresIn: 300,
      });
    });

    it('không bao giờ ký URL cho người không sở hữu', async () => {
      s3.send.mockResolvedValue({ Metadata: { 'owner-id': 'tutor-1' } });

      await expect(service().presignDownload(KEY, student)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(getSignedUrl).not.toHaveBeenCalled();
    });
  });

  describe('assertUploaderRole', () => {
    it.each(['ADMIN', 'TUTOR', 'STUDENT'])('cho phép %s', (role) => {
      expect(() => service().assertUploaderRole(role)).not.toThrow();
    });

    it.each(['PARENT', '', undefined])('từ chối %p', (role) => {
      expect(() => service().assertUploaderRole(role as string)).toThrow(ForbiddenException);
    });
  });

  describe('consumeUploadQuota', () => {
    it('đếm tệp trong cửa sổ một phút và đặt hạn ở lần ghi đầu', async () => {
      redis.incrByWithWindow.mockResolvedValue(3);

      await service().consumeUploadQuota('tutor-1', 3);

      expect(redis.incrByWithWindow.mock.calls[0][0]).toMatch(/^upload-rate:tutor-1:\d+$/);
      expect(redis.incrByWithWindow).toHaveBeenCalledWith(expect.any(String), 3, 120);
    });

    it('ném 429 khi người dùng vượt hạn mức mỗi phút', async () => {
      redis.incrByWithWindow.mockResolvedValue(31);

      await expect(service().consumeUploadQuota('tutor-1', 1)).rejects.toMatchObject({
        status: 429,
      });
      await expect(service().consumeUploadQuota('tutor-1', 1)).rejects.toBeInstanceOf(
        HttpException,
      );
    });

    it('cho qua (fail open) khi Redis lỗi', async () => {
      redis.incrByWithWindow.mockRejectedValue(new Error('down'));
      await expect(service().consumeUploadQuota('tutor-1', 1)).resolves.toBeUndefined();
    });

    it('không làm gì khi chưa nối Redis', async () => {
      await expect(service(false).consumeUploadQuota('tutor-1', 1)).resolves.toBeUndefined();
      expect(redis.incrByWithWindow).not.toHaveBeenCalled();
    });
  });

  it('thư mục avatars chỉ nhận ảnh', async () => {
    const service = new UploadService(
      { send: jest.fn() } as never,
      {
        get: (key: string) => (key === 'CLOUDFLARE_R2_PUBLIC_URL' ? 'https://cdn' : undefined),
      } as never,
    );

    expect(service.folderFor('STUDENT', 'avatar')).toBe('avatars');
    await expect(
      service.upload(
        {
          originalname: 'de.pdf',
          mimetype: 'application/pdf',
          buffer: Buffer.from('%PDF-1'),
        } as never,
        'avatars',
        'u-1',
      ),
    ).rejects.toThrow('Avatar must be an image');
  });
});
