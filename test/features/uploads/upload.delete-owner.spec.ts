import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeleteObjectCommand, HeadObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { UploadService } from 'src/features/uploads/upload.service';

// uuid@14 is ESM-only and jest's CJS transform can't load it.
jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

const config = {
  get: jest.fn((key: string, fallback?: string) =>
    key === 'CLOUDFLARE_R2_BUCKET' ? 'tutor-bucket' : fallback,
  ),
} as unknown as ConfigService;

/** Fake S3: HeadObject answers with the given owner metadata (or a not-found error). */
const makeS3 = (head: { owner?: string } | 'missing') => {
  const send = jest.fn(async (cmd: unknown) => {
    if (cmd instanceof HeadObjectCommand) {
      if (head === 'missing') {
        const err = new Error('NotFound') as Error & { name: string };
        err.name = 'NotFound';
        throw err;
      }
      return { Metadata: head.owner ? { 'owner-id': head.owner } : {} };
    }
    return {};
  });
  return { s3: { send } as unknown as S3Client, send };
};

const sentDelete = (send: jest.Mock) =>
  send.mock.calls.some(([cmd]) => cmd instanceof DeleteObjectCommand);

describe('UploadService.deleteOwned (kiểm tra quyền sở hữu khi xoá qua HTTP)', () => {
  it('cho người tải lên xoá tệp của chính mình', async () => {
    const { s3, send } = makeS3({ owner: 'user-1' });

    await new UploadService(s3, config).deleteOwned('uploads/a.jpg', {
      userId: 'user-1',
      role: 'TUTOR',
    });

    expect(sentDelete(send)).toBe(true);
  });

  it('cho ADMIN xoá mọi đối tượng', async () => {
    const { s3, send } = makeS3({ owner: 'someone-else' });

    await new UploadService(s3, config).deleteOwned('uploads/a.jpg', {
      userId: 'admin-1',
      role: 'ADMIN',
    });

    expect(sentDelete(send)).toBe(true);
  });

  it('từ chối người không sở hữu với 403 và không gửi DeleteObject', async () => {
    const { s3, send } = makeS3({ owner: 'user-2' });

    await expect(
      new UploadService(s3, config).deleteOwned('uploads/a.jpg', {
        userId: 'user-1',
        role: 'TUTOR',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sentDelete(send)).toBe(false);
  });

  it('từ chối người không phải admin khi đối tượng không có metadata chủ sở hữu', async () => {
    const { s3, send } = makeS3({});

    await expect(
      new UploadService(s3, config).deleteOwned('uploads/a.jpg', {
        userId: 'user-1',
        role: 'STUDENT',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sentDelete(send)).toBe(false);
  });

  it('không cho cờ authorized của gateway vượt qua quyền sở hữu khi xoá', async () => {
    const { s3, send } = makeS3({ owner: 'user-2' });

    await expect(
      new UploadService(s3, config).deleteOwned('uploads/a.jpg', {
        userId: 'user-1',
        role: 'TUTOR',
        authorized: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sentDelete(send)).toBe(false);
  });

  it('trả 404 khi đối tượng không tồn tại', async () => {
    const { s3, send } = makeS3('missing');

    await expect(
      new UploadService(s3, config).deleteOwned('uploads/a.jpg', {
        userId: 'admin-1',
        role: 'ADMIN',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(sentDelete(send)).toBe(false);
  });

  it('từ chối khoá không hợp lệ với 400 trước khi chạm S3', async () => {
    const { s3, send } = makeS3({ owner: 'user-1' });

    await expect(
      new UploadService(s3, config).deleteOwned('../x', { userId: 'user-1', role: 'TUTOR' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('Học sinh xoá file bài làm (B-07)', () => {
  const remove = (statuses: string[], role = 'STUDENT') => {
    const { s3, send } = makeS3({ owner: 'user-1' });
    const repo = { submissionStatuses: jest.fn().mockResolvedValue(statuses) };
    const service = new UploadService(s3, config, undefined, repo as never);
    return { send, run: service.deleteOwned('submissions/a.pdf', { userId: 'user-1', role }) };
  };

  it.each([[[]], [['SUBMITTED']], [['RESUBMIT']]])(
    'cho xoá khi trạng thái là %j',
    async (statuses) => {
      const { send, run } = remove(statuses);
      await run;
      expect(sentDelete(send)).toBe(true);
    },
  );

  it.each([[['GRADING']], [['GRADED']], [['SUBMITTED', 'GRADED']]])(
    'chặn khi trạng thái là %j',
    async (statuses) => {
      const { send, run } = remove(statuses);
      await expect(run).rejects.toMatchObject({ message: 'EXERCISE_SUBMISSION_LOCKED' });
      expect(sentDelete(send)).toBe(false);
    },
  );

  it('không áp dụng cho ADMIN', async () => {
    const { send, run } = remove(['GRADED'], 'ADMIN');
    await run;
    expect(sentDelete(send)).toBe(true);
  });
});
