import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ERROR_MESSAGES } from 'src/data/constants';
import { NotificationService } from 'src/features/notification/notification.service';
import type { NotificationRepository } from 'src/features/notification/notification.repository';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const ADMIN = { userId: ID, role: 'ADMIN' };
const OTHER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const dto = (overrides: Record<string, unknown> = {}) =>
  ({ type: 'SYSTEM', title: 't', content: 'c', senderId: ID, ...overrides }) as never;

describe('NotificationService', () => {
  const repo = {
    create: jest.fn(),
    createMany: jest.fn(),
    tutorOwnsClass: jest.fn(),
    tutorTeachesStudent: jest.fn(),
    existingUserIds: jest.fn((ids: string[]) => Promise.resolve(ids)),
    classExists: jest.fn().mockResolvedValue(true),
    studentIdsOfClass: jest.fn(),
    findAll: jest.fn(),
    findById: jest.fn(),
    markAsRead: jest.fn(),
    markAllAsRead: jest.fn(),
    delete: jest.fn(),
  };
  const service = new NotificationService(repo as unknown as NotificationRepository);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
  });

  describe('createNotificationService (luồng có kiểm tra)', () => {
    it('lưu thông báo có mọi id là UUID hợp lệ, mỗi người nhận một dòng', async () => {
      repo.createMany.mockResolvedValue([{ id: 'n1' }]);
      repo.studentIdsOfClass.mockResolvedValue([OTHER, ID]);
      const input = dto({ userId: OTHER, classId: OTHER, studentId: OTHER });

      await expect(service.createNotificationService(input, 'ADMIN')).resolves.toEqual({
        id: 'n1',
      });
      expect(repo.createMany).toHaveBeenCalledWith([
        expect.objectContaining({ userId: OTHER, classId: OTHER }),
        expect.objectContaining({ userId: ID, classId: OTHER }),
      ]);
    });

    it.each([
      ['không có userId, studentId, classId', {}],
      ['lớp không có học sinh', { classId: OTHER }],
    ])('trả 400 và không lưu gì khi %s', async (_label, overrides) => {
      repo.studentIdsOfClass.mockResolvedValue([]);

      await expect(
        service.createNotificationService(dto(overrides), 'ADMIN'),
      ).rejects.toMatchObject({ status: 400, message: ERROR_MESSAGES.NOTIFICATION_NO_RECIPIENT });
      expect(repo.create).not.toHaveBeenCalled();
      expect(repo.createMany).not.toHaveBeenCalled();
    });

    it.each(['senderId', 'userId', 'studentId'])(
      'trả 400 USER_NOT_FOUND khi %s không tồn tại',
      async (field) => {
        repo.existingUserIds.mockImplementationOnce((ids: string[]) =>
          Promise.resolve(ids.filter((id) => id !== OTHER)),
        );

        await expect(
          service.createNotificationService(dto({ userId: ID, [field]: OTHER }), 'ADMIN'),
        ).rejects.toMatchObject({ status: 400, message: ERROR_MESSAGES.USER_NOT_FOUND });
        expect(repo.create).not.toHaveBeenCalled();
        expect(repo.createMany).not.toHaveBeenCalled();
      },
    );

    it('trả 400 CLASS_NOT_FOUND khi lớp không tồn tại', async () => {
      repo.classExists.mockResolvedValueOnce(false);

      await expect(
        service.createNotificationService(dto({ classId: OTHER }), 'ADMIN'),
      ).rejects.toMatchObject({ status: 400, message: ERROR_MESSAGES.CLASS_NOT_FOUND });
      expect(repo.createMany).not.toHaveBeenCalled();
    });

    describe('quy tắc người nhận của TUTOR', () => {
      const tutorDto = (overrides: Record<string, unknown> = {}) =>
        dto({ type: 'STUDENT', ...overrides });

      it('được gửi cho lớp mình dạy và phát tới mọi học sinh trong lớp', async () => {
        repo.tutorOwnsClass.mockResolvedValue(true);
        repo.studentIdsOfClass.mockResolvedValue([OTHER]);
        repo.createMany.mockResolvedValue([{ id: 'n2' }]);

        await service.createNotificationService(tutorDto({ classId: OTHER }), 'TUTOR');
        expect(repo.tutorOwnsClass).toHaveBeenCalledWith(OTHER, ID);
        expect(repo.createMany).toHaveBeenCalledWith([expect.objectContaining({ userId: OTHER })]);
      });

      it('từ chối lớp mình không dạy', async () => {
        repo.tutorOwnsClass.mockResolvedValue(false);

        await expect(
          service.createNotificationService(tutorDto({ classId: OTHER }), 'TUTOR'),
        ).rejects.toMatchObject({ status: 403 });
        expect(repo.createMany).not.toHaveBeenCalled();
        expect(repo.create).not.toHaveBeenCalled();
      });

      it('từ chối studentId hoặc userId không thuộc lớp nào của mình', async () => {
        repo.tutorTeachesStudent.mockResolvedValue(false);

        await expect(
          service.createNotificationService(tutorDto({ studentId: OTHER }), 'TUTOR'),
        ).rejects.toMatchObject({ status: 403 });
        await expect(
          service.createNotificationService(tutorDto({ userId: OTHER }), 'TUTOR'),
        ).rejects.toMatchObject({ status: 403 });
        expect(repo.createMany).not.toHaveBeenCalled();
      });

      it('từ chối thông báo không có đối tượng nhận', async () => {
        await expect(service.createNotificationService(tutorDto(), 'TUTOR')).rejects.toMatchObject({
          status: 403,
        });
        expect(repo.createMany).not.toHaveBeenCalled();
      });
    });

    describe('quy tắc STUDENT -> gia sư', () => {
      const studentDto = (overrides: Record<string, unknown> = {}) =>
        dto({ type: 'TUTOR', userId: OTHER, ...overrides });

      it('tạo một thông báo TUTOR cho gia sư đang dạy học sinh', async () => {
        repo.tutorTeachesStudent.mockResolvedValue(true);
        repo.createMany.mockResolvedValue([{ id: 'ns' }]);

        await expect(service.createNotificationService(studentDto(), 'STUDENT')).resolves.toEqual({
          id: 'ns',
        });
        expect(repo.tutorTeachesStudent).toHaveBeenCalledWith(ID, OTHER);
        expect(repo.createMany).toHaveBeenCalledWith([expect.objectContaining({ userId: OTHER })]);
      });

      it.each([
        ['another type', { type: 'STUDENT' }],
        ['a classId', { classId: OTHER }],
        ['a studentId', { studentId: OTHER }],
        ['no userId', { userId: undefined }],
        ['a non-uuid userId', { userId: 'nope' }],
      ])('từ chối %s', async (_label, overrides) => {
        repo.tutorTeachesStudent.mockResolvedValue(true);
        await expect(
          service.createNotificationService(studentDto(overrides), 'STUDENT'),
        ).rejects.toMatchObject({ status: 403 });
        expect(repo.createMany).not.toHaveBeenCalled();
      });

      it('từ chối gia sư không dạy học sinh này', async () => {
        repo.tutorTeachesStudent.mockResolvedValue(false);
        await expect(
          service.createNotificationService(studentDto(), 'STUDENT'),
        ).rejects.toMatchObject({ status: 403 });
        expect(repo.createMany).not.toHaveBeenCalled();
      });

      it('không nới quyền cho vai trò khác (PARENT vẫn không được tạo)', async () => {
        await expect(
          service.createNotificationService(studentDto(), 'PARENT'),
        ).rejects.toMatchObject({ status: 403 });
        expect(repo.tutorTeachesStudent).not.toHaveBeenCalled();
      });
    });

    describe('nút hành động do người dùng đặt (S-07)', () => {
      const action = {
        userId: OTHER,
        actionType: 'PAYMENT',
        actionLabel: 'Thanh toán ngay',
        metadata: { amount: 1 },
      };
      const saved = () => repo.createMany.mock.calls[0][0][0];

      beforeEach(() => {
        repo.tutorTeachesStudent.mockResolvedValue(true);
        repo.createMany.mockResolvedValue([{ id: 'n' }]);
      });

      it.each([
        ['STUDENT', 'TUTOR'],
        ['TUTOR', 'STUDENT'],
      ])('bỏ actionType/actionLabel/metadata của %s, giữ đường dẫn nội bộ', async (role, type) => {
        await service.createNotificationService(
          dto({ ...action, type, redirectUrl: '/classes/1' }),
          role,
        );

        expect(saved()).toMatchObject({ userId: OTHER, redirectUrl: '/classes/1' });
        expect(saved().actionType).toBeUndefined();
        expect(saved().actionLabel).toBeUndefined();
        expect(saved().metadata).toBeUndefined();
      });

      it('bỏ đường dẫn ra ngoài của người dùng', async () => {
        await service.createNotificationService(
          dto({ ...action, type: 'TUTOR', redirectUrl: 'https://pay.example.com' }),
          'STUDENT',
        );
        expect(saved().redirectUrl).toBeUndefined();
      });

      it('ADMIN giữ nguyên', async () => {
        await service.createNotificationService(dto(action), 'ADMIN');
        expect(saved()).toMatchObject({ actionType: 'PAYMENT', metadata: { amount: 1 } });
      });
    });

    it('từ chối khi thiếu senderId với USER_ID_NOT_VALID và không ghi dữ liệu', async () => {
      await expect(
        service.createNotificationService(dto({ senderId: undefined }), 'ADMIN'),
      ).rejects.toMatchObject({
        message: ERROR_MESSAGES.USER_ID_NOT_VALID,
      });
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('từ chối senderId sai định dạng', async () => {
      await expect(
        service.createNotificationService(dto({ senderId: 'not-a-uuid' }), 'ADMIN'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.create).not.toHaveBeenCalled();
    });

    it.each([
      ['classId', ERROR_MESSAGES.CLASS_ID_NOT_VALID],
      ['studentId', ERROR_MESSAGES.STUDENT_ID_NOT_VALID],
    ])('từ chối %s sai định dạng với đúng mã lỗi tương ứng', async (field, code) => {
      await expect(
        service.createNotificationService(dto({ [field]: '123' }), 'ADMIN'),
      ).rejects.toMatchObject({
        message: code,
      });
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('cho phép bỏ trống các id khoá ngoại tuỳ chọn', async () => {
      repo.createMany.mockResolvedValue([{ id: 'n2' }]);

      await expect(
        service.createNotificationService(
          dto({ userId: OTHER, classId: null, studentId: undefined }),
          'ADMIN',
        ),
      ).resolves.toEqual({
        id: 'n2',
      });
    });
  });

  describe('giới hạn theo người thực hiện', () => {
    const student = { userId: ID, role: 'STUDENT' };
    it('markAsRead/delete/findById luôn giới hạn theo người gọi, kể cả ADMIN', async () => {
      repo.findById.mockResolvedValue({ id: ID });
      repo.markAsRead.mockResolvedValue({ id: ID });
      repo.delete.mockResolvedValue(true);
      await service.findById(ID, student);
      await service.markAsRead(ID, student);
      await service.delete(ID, student);
      expect(repo.findById).toHaveBeenLastCalledWith(ID, ID);
      expect(repo.markAsRead).toHaveBeenLastCalledWith(ID, ID);
      expect(repo.delete).toHaveBeenLastCalledWith(ID, ID);
      await service.findById(ID, ADMIN);
      expect(repo.findById).toHaveBeenLastCalledWith(ID, ADMIN.userId);
      await service.markAsRead(ID, ADMIN);
      expect(repo.markAsRead).toHaveBeenLastCalledWith(ID, ADMIN.userId);
      await service.delete(ID, ADMIN);
      expect(repo.delete).toHaveBeenLastCalledWith(ID, ADMIN.userId);
    });

    it('role undefined không được tạo (403)', async () => {
      await expect(service.createNotificationService(dto(), undefined)).rejects.toMatchObject({
        status: 403,
      });
    });
  });

  describe('createInternal (luồng gọi rồi bỏ qua)', () => {
    it('ghi qua repository', async () => {
      repo.create.mockResolvedValue({});

      await expect(service.createInternal(dto())).resolves.toBeUndefined();
      expect(repo.create).toHaveBeenCalledTimes(1);
    });

    it('nuốt lỗi repository và ghi cảnh báo thay vì ném lỗi', async () => {
      repo.create.mockRejectedValue(new Error('db down'));

      await expect(service.createInternal(dto())).resolves.toBeUndefined();
      expect(service['logger'].warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
    });
  });

  describe('đọc và cập nhật', () => {
    it('findAll chuyển nguyên chủ sở hữu và truy vấn cho repository', async () => {
      const query = { page: 2, limit: 5, search: 'x', isRead: false };
      repo.findAll.mockResolvedValue({ data: [], pagination: {} });

      await service.findAll(ID, query as never);

      expect(repo.findAll).toHaveBeenCalledWith(ID, query);
    });

    it('findById trả về dòng khi tồn tại', async () => {
      repo.findById.mockResolvedValue({ id: ID });

      await expect(service.findById(ID, ADMIN)).resolves.toEqual({
        id: ID,
        detailUrl: '/notifications',
      });
    });

    it('findById ném NotFound khi không có dòng', async () => {
      repo.findById.mockResolvedValue(null);

      await expect(service.findById(ID, ADMIN)).rejects.toThrow(NotFoundException);
    });

    it('markAsRead trả về dòng đã cập nhật', async () => {
      repo.markAsRead.mockResolvedValue({ id: ID, isRead: true });

      await expect(service.markAsRead(ID, ADMIN)).resolves.toEqual({
        id: ID,
        isRead: true,
        detailUrl: '/notifications',
      });
    });

    it('markAsRead ném NotFound khi không khớp dòng nào', async () => {
      repo.markAsRead.mockResolvedValue(null);

      await expect(service.markAsRead(ID, ADMIN)).rejects.toThrow(NotFoundException);
    });

    it('markAllAsRead giới hạn theo người dùng và trả về kết quả của repository', async () => {
      repo.markAllAsRead.mockResolvedValue({ rowCount: 3 });

      await expect(service.markAllAsRead(ID)).resolves.toEqual({ rowCount: 3 });
      expect(repo.markAllAsRead).toHaveBeenCalledWith(ID);
    });

    it('delete trả về id khi thành công', async () => {
      repo.delete.mockResolvedValue(true);

      await expect(service.delete(ID, ADMIN)).resolves.toEqual({ id: ID });
    });

    it('delete ném NotFound khi không xoá được gì', async () => {
      repo.delete.mockResolvedValue(false);

      await expect(service.delete(ID, ADMIN)).rejects.toThrow(NotFoundException);
    });
  });
});

describe('Các kiểu lỗi của NotificationService.createInternal', () => {
  it('nuốt rejection không phải Error và ghi log dạng chuỗi', async () => {
    const repo = { create: jest.fn().mockRejectedValue('plain failure') };
    const service = new NotificationService(repo as unknown as NotificationRepository);
    const warn = jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);

    await expect(service.createInternal({} as never)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('Failed to create notification: plain failure');
  });

  it('không reject khi repository ném lỗi đồng bộ', async () => {
    const repo = {
      create: jest.fn(() => {
        throw new Error('sync boom');
      }),
    };
    const service = new NotificationService(repo as unknown as NotificationRepository);
    const warn = jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);

    await expect(service.createInternal({} as never)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('Failed to create notification: sync boom');
  });
});
