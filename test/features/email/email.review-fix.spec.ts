import { readFileSync } from 'fs';
import { join } from 'path';
import { EmailService } from 'src/features/email/email.service';

const sendMock = jest.fn();
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: sendMock })),
}));

const make = (extra: Record<string, string | undefined> = {}) => {
  const v: Record<string, string | undefined> = {
    SMTP_HOST: 'smtp.test',
    MAIL_FROM: 'a@b.c',
    ...extra,
  };
  return new EmailService({
    getOrThrow: (k: string) => v[k],
    get: (k: string, d?: string) => v[k] ?? d,
  } as any);
};

// F-25
describe('Email thử của EmailService (sửa sau review F-25)', () => {
  beforeEach(() => {
    sendMock.mockReset().mockResolvedValue({ messageId: 'm' });
    delete process.env.TEST_EMAIL_RECIPIENT;
  });
  afterEach(() => delete process.env.TEST_EMAIL_RECIPIENT);

  it('từ chối với 400/503 khi chưa đặt TEST_EMAIL_RECIPIENT', async () => {
    await expect(make().testSendEmailService()).rejects.toMatchObject({
      status: 503,
    });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('gửi tới người nhận lấy từ TEST_EMAIL_RECIPIENT (config hoặc env)', async () => {
    process.env.TEST_EMAIL_RECIPIENT = 'qa@example.com';
    await make({ TEST_EMAIL_RECIPIENT: 'qa@example.com' }).testSendEmailService();
    expect(sendMock).toHaveBeenCalledWith(expect.objectContaining({ to: 'qa@example.com' }));
  });

  it('không có email cá nhân viết cứng trong mã nguồn', () => {
    const src = readFileSync(
      join(__dirname, '../../../src/features/email/email.service.ts'),
      'utf8',
    );
    expect(src).not.toContain('dang04223@gmail.com');
  });
});
