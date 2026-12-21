const BRAND_NAME = 'Gia Sư Pro';
const BRAND_COLOR = '#0e9f8e';
const TEXT_COLOR = '#16302b';
const MUTED_COLOR = '#5c726d';

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Notice to the owner of an address that a parent account was created for (S5). It contains no
 * password: the owner sets one through "forgot password", which proves they control the address.
 * If they did not expect it, they can ignore it; nothing is activated without that reset.
 */
export function renderParentLinkedEmail(params: {
  displayName: string;
  email: string;
  /** One-time link where the parent chooses their own password (valid 7 days). */
  setupUrl: string;
}) {
  const name = escapeHtml(params.displayName || 'bạn');
  const email = escapeHtml(params.email);
  const setupUrl = escapeHtml(params.setupUrl);

  const html = `<!DOCTYPE html>
<html lang="vi">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Tài khoản phụ huynh ${BRAND_NAME}</title>
  </head>
  <body style="margin:0;padding:0;background:#f4f8f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f8f7;padding:32px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="background:${BRAND_COLOR};padding:28px 32px;text-align:center;">
                <div style="font-size:13px;letter-spacing:2px;text-transform:uppercase;color:#c9f1ea;font-weight:600;">${BRAND_NAME}</div>
                <div style="margin-top:6px;font-size:22px;font-weight:700;color:#ffffff;">Bạn đã được thêm làm phụ huynh</div>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">
                <p style="margin:0 0 12px 0;font-size:16px;color:${TEXT_COLOR};">Xin chào <strong>${name}</strong>,</p>
                <p style="margin:0 0 20px 0;font-size:15px;line-height:1.6;color:${MUTED_COLOR};">
                  Một tài khoản phụ huynh ${BRAND_NAME} đã được tạo cho địa chỉ <strong>${email}</strong>
                  để liên kết với học sinh. Vì lý do an toàn, mật khẩu không được gửi qua email.
                </p>
                <p style="margin:0 0 20px 0;font-size:15px;line-height:1.6;color:${MUTED_COLOR};">
                  Bấm nút bên dưới để tự chọn mật khẩu. Liên kết chỉ dùng được một lần và có hiệu lực trong 7 ngày.
                </p>
                <div align="center">
                  <a href="${setupUrl}" style="display:inline-block;padding:12px 28px;border-radius:12px;background:${BRAND_COLOR};color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">Đặt mật khẩu</a>
                </div>
                <p style="margin:24px 0 0 0;font-size:13px;line-height:1.6;color:${MUTED_COLOR};">
                  Nếu bạn không liên quan đến việc này, có thể bỏ qua email này.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    `Xin chào ${params.displayName || 'bạn'},`,
    '',
    `Một tài khoản phụ huynh ${BRAND_NAME} đã được tạo cho địa chỉ ${params.email} để liên kết với học sinh.`,
    'Vì lý do an toàn, mật khẩu không được gửi qua email.',
    `Tự chọn mật khẩu tại (một lần, trong 7 ngày): ${params.setupUrl}`,
    'Nếu bạn không liên quan đến việc này, có thể bỏ qua email này.',
    '',
    `— ${BRAND_NAME}`,
  ].join('\n');

  return { html, text };
}
