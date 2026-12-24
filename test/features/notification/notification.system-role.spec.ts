import { NotificationService, SYSTEM_ROLE } from 'src/features/notification/notification.service';
import type { NotificationRepository } from 'src/features/notification/notification.repository';

const SENDER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('NotificationService: vai trò SYSTEM (dịch vụ nội bộ)', () => {
  const repo = {
    create: jest.fn(),
    createMany: jest.fn(),
    tutorOwnsClass: jest.fn(),
    tutorTeachesStudent: jest.fn(),
    existingUserIds: jest.fn((ids: string[]) => Promise.resolve(ids)),
    classExists: jest.fn().mockResolvedValue(true),
    studentIdsOfClass: jest.fn(),
  };
  const service = new NotificationService(repo as unknown as NotificationRepository);
  const dto = (overrides: Record<string, unknown> = {}) =>
    ({
      type: 'TUTOR',
      title: 't',
      content: 'c',
      senderId: SENDER,
      userId: USER,
      ...overrides,
    }) as never;

  beforeEach(() => {
    jest.clearAllMocks();
    repo.createMany.mockResolvedValue([{ id: 'n1' }]);
    repo.tutorTeachesStudent.mockResolvedValue(false);
    repo.tutorOwnsClass.mockResolvedValue(false);
  });

  it('công khai hằng số vai trò SYSTEM', () => {
    expect(SYSTEM_ROLE).toBe('SYSTEM');
  });

  it('tạo mọi loại cho một người dùng mà không kiểm tra quyền sở hữu của gia sư', async () => {
    await expect(
      service.createNotificationService(dto({ type: 'SYSTEM' }), SYSTEM_ROLE),
    ).resolves.toEqual({ id: 'n1' });
    expect(repo.tutorTeachesStudent).not.toHaveBeenCalled();
    expect(repo.tutorOwnsClass).not.toHaveBeenCalled();
    expect(repo.createMany).toHaveBeenCalledWith([expect.objectContaining({ userId: USER })]);
  });

  it('vẫn từ chối vai trò không xác định', async () => {
    await expect(service.createNotificationService(dto(), 'PARENT')).rejects.toThrow();
    expect(repo.createMany).not.toHaveBeenCalled();
  });
});
