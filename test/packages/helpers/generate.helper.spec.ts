import { checkUuidValid } from '@packages/helpers';

describe('checkUuidValid', () => {
  it.each([
    '123e4567-e89b-42d3-a456-426614174000', // v4
    '123e4567-e89b-12d3-8456-426614174000', // v1
    '123E4567-E89B-42D3-A456-426614174000', // upper case
  ])('chấp nhận %s', (uuid) => {
    expect(checkUuidValid({ data: uuid })).toBe(true);
  });

  it.each([
    '',
    'not-a-uuid',
    '123e4567e89b42d3a456426614174000', // no dashes
    '123e4567-e89b-02d3-a456-426614174000', // version 0
    '123e4567-e89b-42d3-c456-426614174000', // invalid variant
    '00000000-0000-0000-0000-000000000000', // nil uuid
  ])('từ chối %j', (value) => {
    expect(checkUuidValid({ data: value })).toBe(false);
  });
});
