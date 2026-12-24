import { renderParentLinkedEmail } from 'src/features/email/templates/parent-linked.template';

/** S5: the parent-linked notice must never carry a password, and must point to the reset flow. */
describe('renderParentLinkedEmail (S5)', () => {
  const out = renderParentLinkedEmail({
    displayName: 'Thi B',
    email: 'parent@x.dev',
    setupUrl: 'https://tutor.example.com/setup-password?token=t1',
  });

  it('không chứa mật khẩu và nói rõ điều đó', () => {
    expect(out.html).not.toMatch(/mật khẩu:/i);
    expect(out.text).toContain('mật khẩu không được gửi qua email');
  });

  it('liên kết tới trang đặt mật khẩu dùng một lần', () => {
    expect(out.html).toContain('href="https://tutor.example.com/setup-password?token=t1"');
    expect(out.text).toContain('https://tutor.example.com/setup-password?token=t1');
  });

  it('escape địa chỉ trong nội dung html', () => {
    const risky = renderParentLinkedEmail({
      displayName: '<b>x</b>',
      email: '"><script>a</script>@x.dev',
      setupUrl: 'https://tutor.example.com/setup-password?token=t2',
    });
    expect(risky.html).not.toContain('<script>');
    expect(risky.html).not.toContain('<b>x</b>');
  });
});
