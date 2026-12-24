import { Reflector } from '@nestjs/core';
import { UnprocessableEntityException } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '@packages/decorators/public.decorator';
import { ZodValidationPipe } from '@packages/pipes';
import {
  createNotificationSchema,
  getNotificationsQuerySchema,
} from '@packages/entities/notification';
import { NotificationController } from 'src/features/notification/notification.controller';
import { NotificationService } from 'src/features/notification/notification.service';

const USER_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const user = { id: USER_ID, role: 'TUTOR' } as never;

describe('NotificationController (HTTP)', () => {
  const service = {
    createNotificationService: jest.fn(),
    findAll: jest.fn(),
    findById: jest.fn(),
    markAsRead: jest.fn(),
    markAllAsRead: jest.fn(),
    delete: jest.fn(),
  };
  const controller = new NotificationController(service as unknown as NotificationService);

  beforeEach(() => jest.clearAllMocks());

  describe('xác thực', () => {
    it('không route nào @Public nên mọi endpoint thông báo đều cần JWT', () => {
      const reflector = new Reflector();
      for (const handler of [
        NotificationController.prototype.create,
        NotificationController.prototype.findAll,
        NotificationController.prototype.findById,
        NotificationController.prototype.markAsRead,
        NotificationController.prototype.markAllAsRead,
        NotificationController.prototype.delete,
      ]) {
        expect(reflector.get<boolean>(IS_PUBLIC_KEY, handler)).toBeUndefined();
      }
    });
  });

  describe('POST / ma trận kiểm tra dữ liệu', () => {
    const pipe = new ZodValidationPipe(createNotificationSchema);
    const valid = { type: 'SYSTEM', title: 'Hi', content: 'Body' };

    it('chấp nhận body hợp lệ tối thiểu', () => {
      expect(pipe.transform(valid)).toMatchObject(valid);
    });

    it.each([
      ['unknown type', { ...valid, type: 'SPAM' }, 'type'],
      ['missing title', { ...valid, title: undefined }, 'title'],
      ['empty title', { ...valid, title: '' }, 'title'],
      ['title over 255 chars', { ...valid, title: 'x'.repeat(256) }, 'title'],
      ['missing content', { ...valid, content: undefined }, 'content'],
      ['non-uuid userId', { ...valid, userId: 'abc' }, 'userId'],
      ['unknown actionType', { ...valid, actionType: 'DELETE' }, 'actionType'],
      ['redirectUrl over 500 chars', { ...valid, redirectUrl: 'x'.repeat(501) }, 'redirectUrl'],
    ])('từ chối %s với 422 và nêu tên trường lỗi', (_label, body, field) => {
      try {
        pipe.transform(body);
        throw new Error('expected validation to fail');
      } catch (err) {
        expect(err).toBeInstanceOf(UnprocessableEntityException);
        const response = (err as UnprocessableEntityException).getResponse() as {
          errors: { field: string }[];
        };
        expect(response.errors.map((e) => e.field)).toContain(field);
      }
    });

    it('create ép senderId theo người đã đăng nhập, bỏ qua giá trị client gửi lên', async () => {
      service.createNotificationService.mockResolvedValue({ id: 'n1' });

      await controller.create(user, { ...valid, senderId: 'spoofed-by-client' } as never);

      expect(service.createNotificationService).toHaveBeenCalledWith(
        expect.objectContaining({ senderId: USER_ID }),
        'TUTOR',
      );
    });
  });

  describe('GET / ma trận tham số truy vấn', () => {
    const pipe = new ZodValidationPipe(getNotificationsQuerySchema);

    it('áp mặc định page=1 và limit=10 khi truy vấn rỗng', () => {
      expect(pipe.transform({})).toEqual({ page: 1, limit: 10 });
    });

    it('ép chuỗi số trong query thành số', () => {
      expect(pipe.transform({ page: '2', limit: '50' })).toMatchObject({ page: 2, limit: 50 });
    });

    it.each([
      ['page=0', { page: '0' }],
      ['limit=101', { limit: '101' }],
      ['limit=abc', { limit: 'abc' }],
      ['type=NOPE', { type: 'NOPE' }],
    ])('từ chối %s', (_label, query) => {
      expect(() => pipe.transform(query)).toThrow(UnprocessableEntityException);
    });

    it('findAll chuyển id người dùng hiện tại và truy vấn đã phân tích cho service', async () => {
      service.findAll.mockResolvedValue({ data: [], pagination: {} });

      await controller.findAll(user, { page: 1, limit: 10, search: 'x' } as never);

      expect(service.findAll).toHaveBeenCalledWith(USER_ID, { page: 1, limit: 10, search: 'x' });
    });
  });

  describe('các route còn lại gọi sang service', () => {
    it('GET /:id, PATCH /:id/read và DELETE /:id truyền nguyên id', async () => {
      service.findById.mockResolvedValue({ id: 'n' });
      service.markAsRead.mockResolvedValue({ id: 'n', isRead: true });
      service.delete.mockResolvedValue({ id: 'n' });

      await expect(controller.findById(user, 'n')).resolves.toEqual({ id: 'n' });
      await expect(controller.markAsRead(user, 'n')).resolves.toEqual({ id: 'n', isRead: true });
      await expect(controller.delete(user, 'n')).resolves.toEqual({ id: 'n' });
      const actor = { userId: USER_ID, role: 'TUTOR' };
      expect(service.findById).toHaveBeenCalledWith('n', actor);
      expect(service.markAsRead).toHaveBeenCalledWith('n', actor);
      expect(service.delete).toHaveBeenCalledWith('n', actor);
    });

    it('PATCH /read-all chỉ đánh dấu thông báo của người dùng hiện tại', async () => {
      service.markAllAsRead.mockResolvedValue({ count: 2 });

      await controller.markAllAsRead(user);

      expect(service.markAllAsRead).toHaveBeenCalledWith(USER_ID);
    });
  });
});
