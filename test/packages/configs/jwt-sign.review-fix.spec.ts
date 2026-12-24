import { ConfigService } from '@nestjs/config';
import { getJwtTokensConfig } from '../../../src/packages/configs/jwt-sign.config';

const cfg = (v: Record<string, string | undefined>) =>
  ({ get: jest.fn((k: string) => v[k]) }) as unknown as ConfigService;

// F-04
describe('getJwtTokensConfig (sửa sau review F-04)', () => {
  it('ném lỗi thay vì dùng secret viết cứng khi chưa cấu hình secret', () => {
    expect(() => getJwtTokensConfig(cfg({}))).toThrow(/JWT_ACCESS_SECRET|JWT_SECRET/);
  });

  it('ưu tiên JWT_ACCESS_SECRET, sau đó đến JWT_SECRET', () => {
    expect(getJwtTokensConfig(cfg({ JWT_ACCESS_SECRET: 'a', JWT_SECRET: 'b' })).accessSecret).toBe(
      'a',
    );
    expect(getJwtTokensConfig(cfg({ JWT_SECRET: 'b' })).accessSecret).toBe('b');
  });
});
