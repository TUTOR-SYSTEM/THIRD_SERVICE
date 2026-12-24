import { UnprocessableEntityException } from '@nestjs/common';
import { z } from 'zod';
import { ZodValidationPipe } from '@packages/pipes';

const schema = z.object({
  name: z.string().min(1),
  age: z.number().int(),
  nested: z.object({ code: z.string() }).optional(),
});

const catchError = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return err as UnprocessableEntityException;
  }
  throw new Error('expected a throw');
};

describe('ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe(schema);

  it('trả dữ liệu đã phân tích cho object hợp lệ', () => {
    expect(pipe.transform({ name: 'A', age: 3 })).toEqual({ name: 'A', age: 3 });
  });

  it('phân tích payload chuỗi JSON (trường form multipart) trước khi kiểm tra', () => {
    expect(pipe.transform(JSON.stringify({ name: 'A', age: 3 }))).toEqual({ name: 'A', age: 3 });
  });

  it('giữ nguyên chuỗi không phải JSON để bước kiểm tra từ chối', () => {
    const err = catchError(() => pipe.transform('not json'));
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect(err.getResponse()).toMatchObject({ statusCode: 422, errors: [{ field: '' }] });
  });

  it('chỉ báo lỗi đầu tiên mỗi trường, dùng đường dẫn có dấu chấm cho trường lồng nhau', () => {
    const err = catchError(() => pipe.transform({ name: '', nested: { code: 1 } }));
    const { errors } = err.getResponse() as { errors: { field: string; code: string }[] };
    expect(errors.map((e) => e.field)).toEqual(['name', 'age', 'nested.code']);
    expect(errors.find((e) => e.field === 'name')?.code).toBe('too_small');
  });

  // BUG (expected to fail): any JSON-looking body string is parsed, so a body that is
  // legitimately a plain string such as "123" is coerced to a number before validation.
  it.failing('không ép kiểu body chuỗi thuần trông giống JSON', () => {
    expect(new ZodValidationPipe(z.string()).transform('123')).toBe('123');
  });
});
