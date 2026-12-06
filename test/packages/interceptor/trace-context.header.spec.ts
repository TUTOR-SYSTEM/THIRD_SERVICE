import { sanitizeTraceHeader } from '@packages/interceptor/trace-context.interceptor';

describe('sanitizeTraceHeader (report F-36)', () => {
  it.each(['3f2504e0-4f89-41d3-9a0c-0305e82c3301', 'gateway', 'third-service', 'a.b_c-d:1'])(
    'accepts a safe id/tag: %s',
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
  ])('drops unsafe header value %p', (value) => {
    expect(sanitizeTraceHeader(value)).toBeUndefined();
  });

  it('accepts a valid Buffer and rejects a buffer with a newline', () => {
    expect(sanitizeTraceHeader(Buffer.from('abc-123'))).toBe('abc-123');
    expect(sanitizeTraceHeader(Buffer.from('abc\nfake'))).toBeUndefined();
  });
});
