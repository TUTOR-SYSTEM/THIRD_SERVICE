import { resolveCorsOrigins, resolveTrustProxy } from '../../../src/packages/helpers/cors.helper';
import { sanitizeLogMessage } from '../../../src/packages/helpers/sanitize-log.helper';

describe('resolveCorsOrigins (F-18)', () => {
  it('dùng allowlist CORS_ORIGINS đã cắt khoảng trắng, bỏ mục rỗng', () => {
    expect(resolveCorsOrigins({ CORS_ORIGINS: ' https://a.com, ,https://b.com ,' } as any)).toEqual(
      ['https://a.com', 'https://b.com'],
    );
  });
  it('allowlist được ưu tiên kể cả ở production', () => {
    expect(
      resolveCorsOrigins({ CORS_ORIGINS: 'https://a.com', NODE_ENV: 'production' } as any),
    ).toEqual(['https://a.com']);
  });
  it('chỉ trả true cho development/test khi không có allowlist, còn lại false', () => {
    expect(resolveCorsOrigins({} as any)).toBe(false);
    expect(resolveCorsOrigins({ NODE_ENV: 'development', CORS_ORIGINS: '  ' } as any)).toBe(true);
    expect(resolveCorsOrigins({ NODE_ENV: 'test' } as any)).toBe(true);
    expect(resolveCorsOrigins({ NODE_ENV: 'production' } as any)).toBe(false);
  });
});

describe('resolveTrustProxy (F-16)', () => {
  it.each([
    [undefined, undefined],
    ['', undefined],
    ['abc', undefined],
    ['-1', undefined],
    ['1.5', undefined],
    ['0', 0],
    [' 2 ', 2],
  ])('TRUST_PROXY=%j -> %j', (raw, expected) => {
    expect(resolveTrustProxy({ TRUST_PROXY: raw } as any)).toBe(expected);
  });
});

describe('sanitizeLogMessage (F-20)', () => {
  it('bỏ tham số khỏi thông điệp Failed query', () => {
    const out = sanitizeLogMessage('Failed query: select 1 where e = $1\nparams: secret@x.com');
    expect(out).toContain('Failed query: select 1');
    expect(out).not.toContain('secret@x.com');
  });
  it('giữ nguyên các thông điệp khác', () => {
    expect(sanitizeLogMessage('boom params: x')).toBe('boom params: x');
  });
  it('giữ nguyên Failed query không có tham số', () => {
    expect(sanitizeLogMessage('Failed query: select 1')).toBe('Failed query: select 1');
  });
});
