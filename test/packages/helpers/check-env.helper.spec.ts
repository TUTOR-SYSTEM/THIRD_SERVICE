import { ConfigService } from '@nestjs/config';
import { validateRequiredEnvs } from '@packages/helpers';

const configWith = (values: Record<string, string | undefined>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

describe('validateRequiredEnvs', () => {
  it('trả true khi mọi biến môi trường bắt buộc đã được đặt', () => {
    expect(validateRequiredEnvs(configWith({ A: 'a', B: 'b' }), ['A', 'B'])).toBe(true);
  });

  it('liệt kê mọi biến bị thiếu hoặc để trống trong lỗi', () => {
    const config = configWith({ A: '  ', C: 'c' });
    expect(() => validateRequiredEnvs(config, ['A', 'B', 'C'])).toThrow(
      'Missing required environment variables:\n- A\n- B',
    );
  });

  it('cho qua khi danh sách yêu cầu rỗng', () => {
    expect(validateRequiredEnvs(configWith({}), [])).toBe(true);
  });
});
