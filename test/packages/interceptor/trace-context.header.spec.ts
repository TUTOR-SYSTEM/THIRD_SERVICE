import { sanitizeTraceHeader } from '@packages/interceptor/trace-context.interceptor';

describe('sanitizeTraceHeader (báo cáo F-36)', () => {
  it.each(['3f2504e0-4f89-41d3-9a0c-0305e82c3301', 'gateway', 'third-service', 'a.b_c-d:1'])(
    'chấp nhận id/tag an toàn: %s',
    (value) => {
      expect(sanitizeTraceHeader(value)).toBe(value);
    },
  );

  it.each([
    'abc\nFAKE [ERROR] forged admin login',
    'abc\r\ndef',
    'abc\tdef',
    'abc def',
    'a'.repeat(129),
    '',
    undefined,
    null,
    {},
    42,
  ])('loại bỏ giá trị header không an toàn %p', (value) => {
    expect(sanitizeTraceHeader(value)).toBeUndefined();
  });

  it('chấp nhận Buffer hợp lệ và từ chối buffer chứa ký tự xuống dòng', () => {
    expect(sanitizeTraceHeader(Buffer.from('abc-123'))).toBe('abc-123');
    expect(sanitizeTraceHeader(Buffer.from('abc\nfake'))).toBeUndefined();
  });
});
