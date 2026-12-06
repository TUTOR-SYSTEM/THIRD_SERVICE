import { bearerToken } from '@packages/guards/jwt-auth.guard';

describe('bearerToken (report F-38)', () => {
  it.each(['Bearer abc', 'bearer abc', 'BEARER abc', 'BeArEr   abc'])(
    'accepts the %s scheme case-insensitively',
    (header) => {
      expect(bearerToken(header)).toBe('abc');
    },
  );

  it('trims surrounding whitespace', () => {
    expect(bearerToken('  Bearer tok  ')).toBe('tok');
  });

  it.each([undefined, '', 'Bearer', 'Bearer ', 'Basic abc', 'tok'])('rejects %p', (header) => {
    expect(bearerToken(header as string | undefined)).toBeUndefined();
  });
});
