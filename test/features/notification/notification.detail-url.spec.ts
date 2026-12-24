import { resolveDetailUrl, withDetailUrl } from 'src/features/notification/notification.detail-url';

describe('URL chi tiết thông báo', () => {
  const originalHosts = process.env.NOTIFICATION_REDIRECT_HOSTS;

  beforeEach(() => {
    process.env.NOTIFICATION_REDIRECT_HOSTS = 'app.example.com';
  });

  afterAll(() => {
    if (originalHosts === undefined) delete process.env.NOTIFICATION_REDIRECT_HOSTS;
    else process.env.NOTIFICATION_REDIRECT_HOSTS = originalHosts;
  });

  it('dùng redirectUrl nội bộ an toàn khi người gửi có đặt', () => {
    expect(resolveDetailUrl({ type: 'TUTOR', redirectUrl: '/exercises/123' })).toBe(
      '/exercises/123',
    );
  });

  it('chỉ chấp nhận URL https khi host nằm trong allowlist', () => {
    expect(resolveDetailUrl({ type: 'TUTOR', redirectUrl: 'https://app.example.com/x' })).toBe(
      'https://app.example.com/x',
    );
    expect(resolveDetailUrl({ type: 'TUTOR', redirectUrl: 'https://evil.com/x' })).toBe(
      '/notifications',
    );
  });

  it('dùng trang mặc định theo loại khi redirectUrl thiếu hoặc không an toàn', () => {
    expect(resolveDetailUrl({ type: 'TUITION', redirectUrl: '//evil.com' })).toBe('/fees');
    expect(resolveDetailUrl({ type: 'STUDENT', redirectUrl: null })).toBe('/grades');
    expect(resolveDetailUrl({ type: 'TUTOR', redirectUrl: '   ' })).toBe('/notifications');
  });

  it('dùng /notifications cho loại không xác định', () => {
    expect(resolveDetailUrl({ type: 'UNKNOWN' })).toBe('/notifications');
  });

  it('thêm detailUrl mà không đổi các trường khác', () => {
    const note = { id: 'n1', type: 'STUDENT', title: 'T', redirectUrl: null };
    expect(withDetailUrl(note)).toEqual({ ...note, detailUrl: '/grades' });
  });
});
