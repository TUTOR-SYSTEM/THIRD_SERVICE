import { z } from 'zod';
import { ZodValidationPipe } from '@packages/pipes';

const catchError = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return err as { getResponse: () => { errors: { field: string; message: string }[] } };
  }
  throw new Error('expected a throw');
};

describe('ZodValidationPipe — mỗi trường một lỗi', () => {
  it('chỉ giữ lỗi đầu tiên của trường vi phạm nhiều quy tắc', () => {
    const pipe = new ZodValidationPipe(z.object({ code: z.string().min(3).email() }));
    const err = catchError(() => pipe.transform({ code: 'x' }));

    const fields = err.getResponse().errors.map((e) => e.field);
    expect(fields).toEqual(['code']);
  });
});
