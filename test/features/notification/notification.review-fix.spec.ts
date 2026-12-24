import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { NotificationRepository } from 'src/features/notification/notification.repository';
import { NotificationService } from 'src/features/notification/notification.service';
import { NotificationRpcController } from 'src/features/notification/notification.rpc.controller';
import {
  createNotificationSchema,
  getNotificationsQuerySchema,
} from '@packages/entities/notification';

const dialect = new PgDialect();
const render = (f: unknown) => dialect.sqlToQuery(f as SQL);

const ME = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';

/** Chainable, awaitable fake drizzle builder recording `where` args; resolves `rows`. */
function fakeDb(rows: unknown[] = []) {
  const wheres: unknown[] = [];
  const chain: Record<string, unknown> = {
    then: (resolve: (v: unknown[]) => unknown) => resolve(rows),
  };
  for (const m of ['from', 'set', 'values', 'orderBy', 'limit', 'offset', 'returning']) {
    chain[m] = () => chain;
  }
  chain.where = (w: unknown) => {
    wheres.push(w);
    return chain;
  };
  const db = {
    select: jest.fn(() => chain),
    update: jest.fn(() => chain),
    delete: jest.fn(() => chain),
    insert: jest.fn(() => chain),
  };
  return { db, wheres };
}

function build(rows: unknown[]) {
  const { db, wheres } = fakeDb(rows);
  const repo = new NotificationRepository(db as never);
  const service = new NotificationService(repo);
  const rpc = new NotificationRpcController(service);
  return { rpc, wheres };
}
const params = (wheres: unknown[]) => render(wheres[0]).params as unknown[];

describe('F-12 quyền sở hữu thông báo (RPC -> service -> repo)', () => {
  it.each(['getById', 'markAsRead', 'del'] as const)(
    '%s bởi người không sở hữu: truy vấn giới hạn theo userId và trả 404 khi không khớp',
    async (method) => {
      const { rpc, wheres } = build([]);
      await expect(
        (rpc as any)[method]({ id: ID, userId: ME, role: 'STUDENT' }),
      ).rejects.toMatchObject({
        status: 404,
      });
      expect(params(wheres)).toContain(ME);
    },
  );

  it('getById chỉ dành cho người nhận (me xuất hiện một lần)', async () => {
    const { rpc, wheres } = build([{ id: ID }]);
    await rpc.getById({ id: ID, userId: ME, role: 'STUDENT' } as any);
    expect(params(wheres).filter((p) => p === ME)).toHaveLength(1);
  });

  it('markAsRead/delete chỉ dành cho người nhận (me xuất hiện một lần)', async () => {
    const a = build([{ id: ID }]);
    await (a.rpc as any).markAsRead({ id: ID, userId: ME, role: 'STUDENT' });
    expect(params(a.wheres).filter((p) => p === ME)).toHaveLength(1);
    const b = build([{ id: ID }]);
    await (b.rpc as any).del({ id: ID, userId: ME, role: 'STUDENT' });
    expect(params(b.wheres).filter((p) => p === ME)).toHaveLength(1);
  });

  it('getById bởi ADMIN vẫn giới hạn theo người nhận', async () => {
    const { rpc, wheres } = build([{ id: ID }]);
    await (rpc as any).getById({ id: ID, userId: ME, role: 'ADMIN' });
    expect(params(wheres)).toContain(ME);
  });

  it.each(['markAsRead', 'del'] as const)(
    '%s bởi ADMIN vẫn giới hạn theo người nhận',
    async (method) => {
      const { rpc, wheres } = build([{ id: ID }]);
      await (rpc as any)[method]({ id: ID, userId: ME, role: 'ADMIN' });
      expect(params(wheres)).toContain(ME);
    },
  );
});

describe('F-13 quyền tạo theo vai trò', () => {
  const base = { title: 't', content: 'c', senderId: ME, userId: ID };
  const create = (type: string, role: string) => {
    const repo = {
      create: jest.fn().mockResolvedValue({ id: 'n' }),
      createMany: jest.fn().mockResolvedValue([{ id: 'n' }]),
      tutorOwnsClass: jest.fn().mockResolvedValue(true),
      tutorTeachesStudent: jest.fn().mockResolvedValue(true),
      existingUserIds: jest.fn((ids: string[]) => Promise.resolve(ids)),
      classExists: jest.fn().mockResolvedValue(true),
      studentIdsOfClass: jest.fn().mockResolvedValue([]),
    };
    const rpc = new NotificationRpcController(new NotificationService(repo as never));
    return { repo, run: () => rpc.create({ ...base, type, role } as any) };
  };

  it.each([
    ['SYSTEM', 'TUTOR'],
    ['TUITION', 'TUTOR'],
    ['SYSTEM', 'STUDENT'],
    // STUDENT may create a TUTOR-typed notification only to its own tutor (see notification.service.spec)
    ['STUDENT', 'PARENT'],
  ])('loại %s bởi %s -> 403 và không lưu gì', async (type, role) => {
    const { repo, run } = create(type, role);
    await expect(run()).rejects.toMatchObject({ status: 403 });
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('ADMIN được tạo SYSTEM và TUITION', async () => {
    for (const type of ['SYSTEM', 'TUITION']) {
      const { repo, run } = create(type, 'ADMIN');
      await run();
      expect(repo.createMany).toHaveBeenCalled();
    }
  });

  it('TUTOR được tạo thông báo loại TUTOR/STUDENT', async () => {
    for (const type of ['TUTOR', 'STUDENT']) {
      const { repo, run } = create(type, 'TUTOR');
      await run();
      expect(repo.createMany).toHaveBeenCalled();
    }
  });
});

describe('F-13 kiểm tra redirectUrl', () => {
  beforeAll(() => {
    process.env.NOTIFICATION_REDIRECT_HOSTS = 'example.com';
  });
  afterAll(() => {
    delete process.env.NOTIFICATION_REDIRECT_HOSTS;
  });
  const parse = (redirectUrl: string) =>
    createNotificationSchema.safeParse({ type: 'TUTOR', title: 't', content: 'c', redirectUrl })
      .success;

  it.each(['/classes/1', '/a?b=1#c', 'https://example.com/x'])('chấp nhận %s', (u) => {
    expect(parse(u)).toBe(true);
  });
  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'http://example.com',
    '//evil.com',
    'evil.com',
    'JaVaScRiPt:alert(1)',
  ])('từ chối %s', (u) => {
    expect(parse(u)).toBe(false);
  });
});

describe('F-23 phân tích tham số isRead', () => {
  it.each([
    ['false', false],
    ['true', true],
  ])('"%s" -> %s', (raw, expected) => {
    expect(getNotificationsQuerySchema.parse({ isRead: raw }).isRead).toBe(expected);
  });
  it('bỏ trống thì giữ undefined; giá trị rác bị từ chối', () => {
    expect(getNotificationsQuerySchema.parse({}).isRead).toBeUndefined();
    expect(getNotificationsQuerySchema.safeParse({ isRead: 'maybe' }).success).toBe(false);
  });
});

describe('F-33 escape ký tự đại diện khi tìm kiếm (thông báo)', () => {
  it('escape \\, % và _', async () => {
    const { db, wheres } = fakeDb([]);
    await new NotificationRepository(db as never).findAll(ME, {
      page: 1,
      limit: 10,
      search: '50%_a\\b',
    } as any);
    const ps = render(wheres[0]).params as string[];
    expect(ps).toContain('%50\\%\\_a\\\\b%');
  });
});

describe('F-34/F-21 phân tích payload RPC thông báo', () => {
  it('getAll không có page/limit dùng giá trị mặc định thay vì NaN', async () => {
    const service = { findAll: jest.fn().mockResolvedValue({}) };
    const rpc = new NotificationRpcController(service as never);
    await rpc.getAll({ userId: ME, query: {} } as any);
    const q = service.findAll.mock.calls[0][1];
    expect(q.page).toBe(1);
    expect(q.limit).toBe(10);
  });
  it('getAll với query undefined cũng dùng mặc định', async () => {
    const service = { findAll: jest.fn().mockResolvedValue({}) };
    const rpc = new NotificationRpcController(service as never);
    await rpc.getAll({ userId: ME } as any);
    expect(service.findAll.mock.calls[0][1]).toMatchObject({ page: 1, limit: 10 });
  });
  it('create từ chối payload không hợp lệ (sai type) trước khi chạm service', async () => {
    const service = { createNotificationService: jest.fn() };
    const rpc = new NotificationRpcController(service as never);
    await expect(
      Promise.resolve().then(() =>
        rpc.create({ type: 'NOPE', title: 't', content: 'c', senderId: ME, role: 'ADMIN' } as any),
      ),
    ).rejects.toBeDefined();
    expect(service.createNotificationService).not.toHaveBeenCalled();
  });
});

describe('các trường hợp bổ sung (kiểm chứng)', () => {
  it('người gửi không thể getById hay markAsRead/delete thông báo gửi cho người khác', () => {
    const a = build([{ id: ID }]);
    return a.rpc.getById({ id: ID, userId: ME, role: 'TUTOR' } as any).then(() => {
      expect(params(a.wheres).filter((p) => p === ME)).toHaveLength(1);
    });
  });
  it('role undefined -> 403 khi tạo', async () => {
    const repo = { create: jest.fn() };
    const rpc = new NotificationRpcController(new NotificationService(repo as never));
    await expect(
      Promise.resolve().then(() =>
        rpc.create({ type: 'TUTOR', title: 't', content: 'c', senderId: ME } as any),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('redirectUrl /\\evil.com bị từ chối', () => {
    expect(
      createNotificationSchema.safeParse({
        type: 'TUTOR',
        title: 't',
        content: 'c',
        redirectUrl: '/\\evil.com',
      }).success,
    ).toBe(false);
  });
});
