import {
  DEFAULT_PASSWORD_RESET_URL_BASE,
  resolvePasswordResetUrlBase,
} from 'src/features/email/email-url-base';

describe('resolvePasswordResetUrlBase (report F-28)', () => {
  it('falls back to localhost outside production', () => {
    expect(resolvePasswordResetUrlBase(undefined, 'development')).toBe(
      DEFAULT_PASSWORD_RESET_URL_BASE,
    );
    expect(resolvePasswordResetUrlBase('', 'test')).toBe(DEFAULT_PASSWORD_RESET_URL_BASE);
    expect(resolvePasswordResetUrlBase('http://localhost:3000', 'test')).toBe(
      'http://localhost:3000',
    );
  });

  it('strips trailing slashes so links do not contain //', () => {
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
  ])('rejects %s as the production base', (value) => {
    expect(() => resolvePasswordResetUrlBase(value, 'production')).toThrow('public https URL');
  });

  it('rejects an unset base in production', () => {
    expect(() => resolvePasswordResetUrlBase(undefined, 'production')).toThrow('public https URL');
    expect(() => resolvePasswordResetUrlBase('   ', 'production')).toThrow('public https URL');
  });

  it('rejects invalid or non-http URLs', () => {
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

  it('accepts the production https domain', () => {
    expect(resolvePasswordResetUrlBase('https://tutor.haiphan.org', 'production')).toBe(
      'https://tutor.haiphan.org',
    );
  });
});
