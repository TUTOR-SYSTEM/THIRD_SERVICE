import { bearerToken } from '@packages/guards/jwt-auth.guard';

describe('bearerToken (báo cáo F-38)', () => {
  it.each(['Bearer abc', 'bearer abc', 'BEARER abc', 'BeArEr   abc'])(
    'chấp nhận scheme %s không phân biệt hoa thường',
    (header) => {
      expect(bearerToken(header)).toBe('abc');
    },
  );

  it('cắt khoảng trắng hai đầu', () => {
    expect(bearerToken('  Bearer tok  ')).toBe('tok');
  });

  it.each([undefined, '', 'Bearer', 'Bearer ', 'Basic abc', 'tok'])('từ chối %p', (header) => {
    expect(bearerToken(header as string | undefined)).toBeUndefined();
  });
});
