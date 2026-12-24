import { ConfigService } from '@nestjs/config';
import { EmailService } from 'src/features/email/email.service';
import { EmailRpcController } from 'src/features/email/email.rpc.controller';
import { renderParentLinkedEmail } from 'src/features/email/templates/parent-linked.template';
import { renderAccountCreatedEmail } from 'src/features/email/templates/account-created.template';
import { renderAccountExistsEmail } from 'src/features/email/templates/account-exists.template';
import { renderPasswordResetOtpEmail } from 'src/features/email/templates/password-reset-otp.template';

const sendMail = jest.fn().mockResolvedValue({ messageId: 'm1' });
jest.mock('nodemailer', () => ({ createTransport: jest.fn(() => ({ sendMail })) }));

const config = {
  getOrThrow: jest.fn((key: string) => (key === 'SMTP_HOST' ? 'smtp.test' : 'a@tutor.dev')),
  get: jest.fn((key: string, fallback?: string) =>
    key === 'PASSWORD_RESET_URL_BASE' ? 'https://app.tutor.dev' : fallback,
  ),
} as unknown as ConfigService;

describe('Email báo đã liên kết phụ huynh', () => {
  beforeEach(() => sendMail.mockClear());

  it('gửi liên kết đặt mật khẩu với token đã mã hoá URL, không kèm mật khẩu', async () => {
    await new EmailService(config).sendParentLinkedMail({
      to: 'ph@tutor.dev',
      displayName: 'Lan',
      email: 'ph@tutor.dev',
      setupToken: 'a b&c',
    });

    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe('ph@tutor.dev');
    expect(mail.subject).toBe('Bạn đã được thêm làm phụ huynh');
    expect(mail.text).toContain('https://app.tutor.dev/setup-password?token=a%20b%26c');
  });

  it.each([
    ['Lan', 'Lan'],
    [undefined, ''],
  ])('RPC giới hạn theo người nhận rồi gửi (displayName=%s)', async (given, sent) => {
    const service = { sendParentLinkedMail: jest.fn().mockResolvedValue({ ok: true }) };
    const redis = { incrWithWindow: jest.fn().mockResolvedValue(1) };
    const controller = new EmailRpcController(service as never, redis as never);

    await controller.sendParentLinked({
      to: 'ph@tutor.dev',
      email: 'ph@tutor.dev',
      setupToken: 'tok',
      displayName: given,
    } as never);

    expect(redis.incrWithWindow).toHaveBeenCalled();
    expect(service.sendParentLinkedMail).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: sent, setupToken: 'tok' }),
    );
  });
});

describe('Mẫu email khi không có tên hiển thị', () => {
  const email = 'x@tutor.dev';

  it.each([
    [
      'phụ huynh',
      () => renderParentLinkedEmail({ displayName: '', email, setupUrl: 'https://a.dev' }),
    ],
    [
      'tạo tài khoản',
      () =>
        renderAccountCreatedEmail({
          displayName: '',
          email,
          username: 'u',
          password: 'p',
          loginUrl: 'https://a.dev',
        }),
    ],
    [
      'tài khoản đã tồn tại',
      () =>
        renderAccountExistsEmail({
          displayName: '',
          email,
          loginUrl: 'https://a.dev',
        } as never),
    ],
    [
      'mã đặt lại mật khẩu',
      () => renderPasswordResetOtpEmail({ displayName: '', otp: '123456' } as never),
    ],
  ])('mẫu %s chào bằng "bạn"', (_name, render) => {
    expect(render().text).toContain('bạn');
  });
});
