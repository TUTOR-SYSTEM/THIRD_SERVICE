import { BadRequestException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { NotificationRepository } from 'src/features/notification/notification.repository';
import { NotificationService } from 'src/features/notification/notification.service';
import { isSafeRedirectUrl } from '@packages/entities/notification/notification.schema';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

/** Query builder giả kiểu drizzle: mỗi bước trả lại chính nó, `await` cho ra `result`. */
const chain = (result: unknown) => {
  const c: Record<string, jest.Mock> & { then?: unknown } = {};
  for (const step of ['from', 'innerJoin', 'where', 'limit', 'values', 'returning']) {
    c[step] = jest.fn(() => c);
  }
  c.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return c;
};

describe('NotificationRepository (bổ sung)', () => {
  const db = { insert: jest.fn(), select: jest.fn() };
  const repo = new NotificationRepository(db as never);

  beforeEach(() => jest.clearAllMocks());

  it('createMany không chạm DB khi danh sách rỗng', async () => {
    await expect(repo.createMany([])).resolves.toEqual([]);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('createMany chèn mỗi người nhận một dòng, đổi null thành undefined', async () => {
    const q = chain([{ id: 'n1' }, { id: 'n2' }]);
    db.insert.mockReturnValue(q);
    const base = { type: 'SYSTEM', title: 't', content: 'c', classId: null } as never;

    const rows = await repo.createMany([
      { ...(base as object), userId: A } as never,
      { ...(base as object), userId: B, subContent: 's', metadata: { k: 1 } } as never,
    ]);

    expect(rows).toHaveLength(2);
    expect(q.values).toHaveBeenCalledWith([
      expect.objectContaining({ userId: A, classId: undefined, subContent: undefined }),
      expect.objectContaining({ userId: B, subContent: 's', metadata: { k: 1 } }),
    ]);
  });

  it.each([
    [[{ id: 'x' }], true],
    [[], false],
  ])('tutorOwnsClass với kết quả %j trả về %s', async (rows, expected) => {
    db.select.mockReturnValue(chain(rows));
    await expect(repo.tutorOwnsClass(A, B)).resolves.toBe(expected);
  });

  it.each([
    [[{ id: 'x' }], true],
    [[], false],
  ])('tutorTeachesStudent với kết quả %j trả về %s', async (rows, expected) => {
    db.select.mockReturnValue(chain(rows));
    await expect(repo.tutorTeachesStudent(A, B)).resolves.toBe(expected);
  });

  it('studentIdsOfClass trả về danh sách id học sinh của lớp', async () => {
    db.select.mockReturnValue(chain([{ studentId: A }, { studentId: B }]));
    await expect(repo.studentIdsOfClass(A)).resolves.toEqual([A, B]);
  });
});

describe('NotificationService (bổ sung)', () => {
  const repo = {
    create: jest.fn(),
    createMany: jest.fn(),
    findById: jest.fn(),
    existingUserIds: jest.fn((ids: string[]) => Promise.resolve(ids)),
    classExists: jest.fn().mockResolvedValue(true),
    studentIdsOfClass: jest.fn(),
    tutorTeachesStudent: jest.fn(),
  };
  const service = new NotificationService(repo as never);
  const dto = { type: 'TUTOR', title: 't', content: 'c', senderId: A, userId: B } as never;

  beforeEach(() => jest.resetAllMocks());
  afterEach(() => jest.restoreAllMocks());

  it.each([new Error('mất kết nối'), 'chuỗi lỗi'])(
    'createInternal chỉ ghi cảnh báo, không ném lỗi (%s)',
    async (error) => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      repo.create.mockRejectedValue(error);

      await expect(service.createInternal(dto)).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalled();
    },
  );

  it.each(['', 'khong-phai-uuid'])('id "%s" được coi là không tìm thấy', async (id) => {
    await expect(service.findById(id, { id: A } as never)).rejects.toThrow(NotFoundException);
    expect(repo.findById).not.toHaveBeenCalled();
  });

  it('STUDENT thiếu senderId hợp lệ bị báo dữ liệu sai', async () => {
    await expect(
      service.createNotificationService({ ...(dto as object), senderId: 'x' } as never, 'STUDENT'),
    ).rejects.toThrow(BadRequestException);
  });

  it('STUDENT thiếu người nhận hợp lệ bị từ chối', async () => {
    await expect(
      service.createNotificationService({ ...(dto as object), userId: null } as never, 'STUDENT'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('STUDENT không được gửi cho gia sư không dạy mình', async () => {
    repo.tutorTeachesStudent.mockResolvedValue(false);
    await expect(service.createNotificationService(dto, 'STUDENT')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('từ chối khi số người nhận vượt giới hạn', async () => {
    repo.classExists.mockResolvedValue(true);
    repo.existingUserIds.mockImplementation((ids: string[]) => Promise.resolve(ids));
    repo.studentIdsOfClass.mockResolvedValue(Array.from({ length: 2000 }, (_, i) => `s${i}`));

    await expect(
      service.createNotificationService(
        { type: 'SYSTEM', title: 't', content: 'c', senderId: A, classId: B } as never,
        'ADMIN',
      ),
    ).rejects.toThrow('too many recipients');
    expect(repo.createMany).not.toHaveBeenCalled();
  });
});

describe('isSafeRedirectUrl (bổ sung)', () => {
  it('từ chối URL https không phân tích được', () => {
    expect(isSafeRedirectUrl('https://[')).toBe(false);
  });
});
