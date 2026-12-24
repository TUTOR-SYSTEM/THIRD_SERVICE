import {
  DEFAULT_PASSWORD_RESET_URL_BASE,
  resolvePasswordResetUrlBase,
} from 'src/features/email/email-url-base';

describe('resolvePasswordResetUrlBase (báo cáo F-28)', () => {
  it('dùng localhost khi không phải production', () => {
    expect(resolvePasswordResetUrlBase(undefined, 'development')).toBe(
      DEFAULT_PASSWORD_RESET_URL_BASE,
    );
    expect(resolvePasswordResetUrlBase('', 'test')).toBe(DEFAULT_PASSWORD_RESET_URL_BASE);
    expect(resolvePasswordResetUrlBase('http://localhost:3000', 'test')).toBe(
      'http://localhost:3000',
    );
  });

  it('bỏ dấu gạch chéo cuối để liên kết không chứa //', () => {
    expect(resolvePasswordResetUrlBase('https://tutor.haiphan.org/', 'production')).toBe(
      'https://tutor.haiphan.org',
    );
    expect(resolvePasswordResetUrlBase('https://tutor.haiphan.org///', 'production')).toBe(
      'https://tutor.haiphan.org',
    );
  });

  it.each([
    'http://localhost:3000',
    'https://localhost:3000',
    'https://127.0.0.1',
    'https://0.0.0.0',
    'http://tutor.haiphan.org',
  ])('từ chối %s làm URL gốc cho production', (value) => {
    expect(() => resolvePasswordResetUrlBase(value, 'production')).toThrow('public https URL');
  });

  it('từ chối khi production không đặt URL gốc', () => {
    expect(() => resolvePasswordResetUrlBase(undefined, 'production')).toThrow('public https URL');
    expect(() => resolvePasswordResetUrlBase('   ', 'production')).toThrow('public https URL');
  });

  it('từ chối URL sai định dạng hoặc không phải http', () => {
    expect(() => resolvePasswordResetUrlBase('not a url', 'test')).toThrow('absolute URL');
    expect(() => resolvePasswordResetUrlBase('ftp://tutor.haiphan.org', 'test')).toThrow(
      'http or https',
    );
    expect(() =>
      resolvePasswordResetUrlBase('https://user:pass@tutor.haiphan.org', 'test'),
    ).toThrow('credentials');
    expect(() => resolvePasswordResetUrlBase('https://tutor.haiphan.org?x=1', 'test')).toThrow(
      'without query',
    );
  });

  it('chấp nhận tên miền https của production', () => {
    expect(resolvePasswordResetUrlBase('https://tutor.haiphan.org', 'production')).toBe(
      'https://tutor.haiphan.org',
    );
  });
});
