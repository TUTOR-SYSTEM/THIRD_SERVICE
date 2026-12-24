import { describeError, formatErrorLog } from '@packages/helpers/describe-error.helper';

describe('describeError (báo cáo F-37)', () => {
  it('giữ name, message, code và address:port', () => {
    const out = describeError({
      name: 'Error',
      message: 'connect ECONNREFUSED',
      code: 'ECONNREFUSED',
      address: '10.0.0.5',
      port: 6379,
    });
    expect(out).toContain('Error: connect ECONNREFUSED');
    expect(out).toContain('code=ECONNREFUSED');
    expect(out).toContain('target=10.0.0.5:6379');
  });

  it('không bao giờ ghi giá trị detail của Postgres vào log (thông tin cá nhân)', () => {
    const out = describeError({
      name: 'PostgresError',
      message: 'duplicate key value violates unique constraint',
      code: '23505',
      constraint_name: 'users_email_unique',
      detail: 'Key (email)=(victim@example.com) already exists.',
    });
    expect(out).toContain('code=23505');
    expect(out).toContain('constraint=users_email_unique');
    expect(out).not.toContain('victim@example.com');
    expect(out).not.toContain('detail=');
  });

  it('không biến object thành chuỗi [object Object]', () => {
    const out = describeError({ name: 'Error', message: 'x', code: { nested: true } });
    expect(out).not.toContain('[object Object]');
    expect(out).not.toContain('nested');
  });

  it('xử lý được kiểu nguyên thuỷ, null và undefined', () => {
    expect(describeError(null)).toBe('null');
    expect(describeError(undefined)).toBe('undefined');
    expect(describeError('boom')).toBe('boom');
    expect(describeError(42)).toBe('42');
  });

  it('bao gồm cause lồng nhau và các lỗi thành viên của AggregateError', () => {
    const out = describeError({
      name: 'AggregateError',
      message: 'all failed',
      errors: [
        { name: 'Error', message: 'e1' },
        { name: 'Error', message: 'e2' },
      ],
      cause: { name: 'Error', message: 'inner' },
    });
    expect(out).toContain('e1');
    expect(out).toContain('e2');
    expect(out).toContain('cause=(Error: inner)');
  });

  it('bỏ tham số SQL đã bind qua formatErrorLog', () => {
    const out = formatErrorLog('[X]', new Error('Failed query: select 1\nparams: secret@x.com'));
    expect(out).not.toContain('secret@x.com');
  });
});
