import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailService } from 'src/features/email/email.service';

const sendMock = jest.fn();

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: sendMock })),
}));

const makeConfig = (values: Record<string, string | undefined>) =>
  ({
    getOrThrow: jest.fn((key: string) => {
      if (values[key] === undefined) throw new Error(`Missing ${key}`);
      return values[key];
    }),
    get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback),
  }) as unknown as ConfigService;

const baseConfig = {
  SMTP_HOST: 'smtp.test',
  MAIL_FROM: 'Tutor <noreply@tutor.dev>',
};

describe('EmailService', () => {
  beforeEach(() => {
    sendMock.mockReset();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('ném lỗi khi khởi tạo nếu thiếu SMTP_HOST hoặc MAIL_FROM', () => {
    expect(() => new EmailService(makeConfig({ MAIL_FROM: 'a@b.c' }))).toThrow('SMTP_HOST');
    expect(() => new EmailService(makeConfig({ SMTP_HOST: 'smtp.test' }))).toThrow('MAIL_FROM');
  });

  it('từ chối khởi tạo ở production khi URL gốc là localhost hoặc chưa đặt (báo cáo F-28)', () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(
        () =>
          new EmailService(
            makeConfig({ ...baseConfig, PASSWORD_RESET_URL_BASE: 'http://localhost:3000' }),
          ),
      ).toThrow('public https URL');
      expect(() => new EmailService(makeConfig(baseConfig))).toThrow('public https URL');
      expect(
        () =>
          new EmailService(
            makeConfig({ ...baseConfig, PASSWORD_RESET_URL_BASE: 'https://tutor.haiphan.org' }),
          ),
      ).not.toThrow();
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  it('gửi mã đặt lại dạng từng ô chữ số trong html và dạng văn bản thuần', async () => {
    sendMock.mockResolvedValue({ messageId: 'msg_1' });
    const service = new EmailService(makeConfig(baseConfig));

    const result = await service.sendPasswordResetOtpMail({
      to: 'parent@x.dev',
      otp: '482931',
      displayName: 'Lan',
    });

    expect(result).toEqual({ id: 'msg_1' });
    const payload = sendMock.mock.calls[0][0];
    expect(payload.from).toBe('Tutor <noreply@tutor.dev>');
    expect(payload.to).toBe('parent@x.dev');
    expect(payload.subject).toBe('Mã đặt lại mật khẩu của bạn');
    expect(payload.subject).not.toContain('482931');
    // One boxed cell per digit, in order.
    for (const digit of '482931') {
      expect(payload.html).toContain(
        `font-size:28px;font-weight:700;color:#16302b;animation:otpDigitIn 0.9s ease-out ${('482931'.indexOf(digit) * 0.12).toFixed(2)}s both;">${digit}</td>`,
      );
    }
    expect(payload.html).toContain('Mã có hiệu lực trong 5 phút');
    expect(payload.text).toContain('Mã xác nhận: 482931');
    // The reset is a code now: no link to the reset page is sent.
    expect(payload.html).not.toContain('reset-password?token=');
    expect(payload.text).not.toContain('reset-password?token=');
  });

  it('escape ký tự HTML đặc biệt trong tên hiển thị nhưng giữ nguyên ở bản văn bản thuần', async () => {
    sendMock.mockResolvedValue({ messageId: 'm' });
    const service = new EmailService(makeConfig(baseConfig));
    const name = `<script>"x"&'y'</script>`;

    await service.sendPasswordResetOtpMail({ to: 'a@b.c', otp: '123456', displayName: name });

    const { html, text } = sendMock.mock.calls[0][0];
    expect(html).not.toContain('<script>');
    expect(html).toContain('&#60;script&#62;');
    expect(html).toContain('&#34;x&#34;&#38;&#39;y&#39;');
    expect(text).toContain(name);
  });

  it('ghi log và ném lại lỗi khi transport từ chối', async () => {
    sendMock.mockRejectedValue(new Error('domain not verified'));
    const service = new EmailService(makeConfig(baseConfig));

    await expect(
      service.sendPasswordResetOtpMail({ to: 'a@b.c', otp: '123456', displayName: 'A' }),
    ).rejects.toThrow('domain not verified');
    expect(Logger.prototype.error).toHaveBeenCalled();
  });

  it('truyền tiếp ngoại lệ transport từ nodemailer', async () => {
    sendMock.mockRejectedValue(new Error('ECONNRESET'));
    const service = new EmailService(
      makeConfig({ ...baseConfig, TEST_EMAIL_RECIPIENT: 'qa@x.dev' }),
    );

    await expect(service.testSendEmailService()).rejects.toThrow('ECONNRESET');
  });
});

describe('Cấu hình transport SMTP của EmailService', () => {
  const nodemailer = jest.requireMock('nodemailer') as { createTransport: jest.Mock };

  beforeEach(() => nodemailer.createTransport.mockClear());

  it('tạo transport từ biến SMTP_* với cổng 587; mặc định bắt buộc STARTTLS', () => {
    new EmailService(makeConfig({ ...baseConfig, SMTP_HOST: 'smtp.x.dev' }));
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.x.dev',
        port: 587,
        secure: false,
        requireTLS: true,
        auth: undefined,
        connectionTimeout: 10_000,
      }),
    );
  });

  it('SMTP_REQUIRE_TLS=false cho phép dùng relay nội bộ không có STARTTLS', () => {
    const prev = process.env.SMTP_REQUIRE_TLS;
    process.env.SMTP_REQUIRE_TLS = 'false';
    try {
      new EmailService(makeConfig({ ...baseConfig, SMTP_HOST: 'localhost' }));
    } finally {
      if (prev === undefined) delete process.env.SMTP_REQUIRE_TLS;
      else process.env.SMTP_REQUIRE_TLS = prev;
    }
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ requireTLS: false }),
    );
  });

  it('dùng TLS ngầm ở cổng 465 và gửi auth khi có user/pass', () => {
    new EmailService(
      makeConfig({
        ...baseConfig,
        SMTP_HOST: 'smtp.x.dev',
        SMTP_PORT: '465',
        SMTP_USER: 'u',
        SMTP_PASS: 'p',
      }),
    );
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ port: 465, secure: true, auth: { user: 'u', pass: 'p' } }),
    );
  });

  it('ném lỗi khi có SMTP_USER mà thiếu SMTP_PASS (hoặc ngược lại)', () => {
    expect(
      () => new EmailService(makeConfig({ ...baseConfig, SMTP_HOST: 'h', SMTP_USER: 'u' })),
    ).toThrow('SMTP_USER and SMTP_PASS');
  });

  it('ném lỗi khi SMTP_PORT không phải số', () => {
    expect(
      () => new EmailService(makeConfig({ ...baseConfig, SMTP_HOST: 'h', SMTP_PORT: 'abc' })),
    ).toThrow('SMTP_PORT');
  });
});
