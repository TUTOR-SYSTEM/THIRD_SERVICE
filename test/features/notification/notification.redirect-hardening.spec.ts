import {
  createNotificationSchema,
  isSafeRedirectUrl,
} from 'src/packages/entities/notification/notification.schema';
import { getNotificationsQuerySchema } from 'src/packages/entities/notification/notification.schema';

describe('gia cố redirectUrl của thông báo', () => {
  const originalHosts = process.env.NOTIFICATION_REDIRECT_HOSTS;
  beforeEach(() => {
    process.env.NOTIFICATION_REDIRECT_HOSTS = 'app.example.com, Docs.example.com';
  });
  afterAll(() => {
    if (originalHosts === undefined) delete process.env.NOTIFICATION_REDIRECT_HOSTS;
    else process.env.NOTIFICATION_REDIRECT_HOSTS = originalHosts;
  });

  it.each(['/', '/classes/1', '/a?b=c#d'])('chấp nhận đường dẫn nội bộ %s', (value) => {
    expect(isSafeRedirectUrl(value)).toBe(true);
  });

  it.each([
    '//evil.com',
    '/\\evil.com',
    '/\t/evil.com',
    '/\n/evil.com',
    '/\r/evil.com',
    '/ /evil.com',
    '/a\\b',
    '/a\u0000b',
    'javascript:alert(1)',
    'http://app.example.com/x',
  ])('từ chối giá trị không an toàn %j', (value) => {
    expect(isSafeRedirectUrl(value)).toBe(false);
  });

  it('chỉ chấp nhận https với host trong allowlist (không phân biệt hoa thường)', () => {
    expect(isSafeRedirectUrl('https://app.example.com/x')).toBe(true);
    expect(isSafeRedirectUrl('https://docs.example.com/x')).toBe(true);
    expect(isSafeRedirectUrl('https://evil.com/x')).toBe(false);
    expect(isSafeRedirectUrl('https://app.example.com.evil.com/x')).toBe(false);
    expect(isSafeRedirectUrl('https://user:pw@app.example.com/x')).toBe(false);
  });

  it('từ chối mọi URL https tuyệt đối khi allowlist rỗng', () => {
    delete process.env.NOTIFICATION_REDIRECT_HOSTS;
    expect(isSafeRedirectUrl('https://app.example.com/x')).toBe(false);
    expect(isSafeRedirectUrl('/internal')).toBe(true);
  });

  it('từ chối redirectUrl không an toàn qua schema tạo mới', () => {
    const result = createNotificationSchema.safeParse({
      type: 'SYSTEM',
      title: 't',
      content: 'c',
      redirectUrl: '/\t/evil.com',
    });
    expect(result.success).toBe(false);
  });
});

describe('tìm kiếm khi truy vấn thông báo', () => {
  it.each(['', '   '])('coi chuỗi tìm kiếm trống %j là không tìm kiếm', (search) => {
    const parsed = getNotificationsQuerySchema.parse({ search });
    expect(parsed.search).toBeUndefined();
  });

  it('giữ từ khoá tìm kiếm thật', () => {
    expect(getNotificationsQuerySchema.parse({ search: ' exam ' }).search).toBe('exam');
  });
});
