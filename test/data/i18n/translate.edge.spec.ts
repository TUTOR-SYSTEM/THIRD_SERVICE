import { translateMessage, type TranslationDict } from 'src/data/i18n';

// Entries with no translation for any language, to hit the last-resort fallbacks.
const dict = {
  EMPTY: {} as unknown as { vi: string; en: string },
} as unknown as TranslationDict;

describe('translateMessage — các trường hợp biên khi dự phòng', () => {
  it('trả về chuỗi rỗng khi thông báo undefined hoặc rỗng', () => {
    expect(translateMessage(dict, undefined, 'en')).toBe('');
    expect(translateMessage(dict, '', 'en')).toBe('');
  });

  it('trả về nguyên mã khi mục khớp chính xác không có bản dịch nào', () => {
    expect(translateMessage(dict, 'EMPTY', 'en')).toBe('EMPTY');
  });

  it('giữ nguyên mã khi thông báo ghép có mục nhưng thiếu bản dịch', () => {
    expect(translateMessage(dict, 'EMPTY: detail', 'en')).toBe('EMPTY: detail');
  });

  it('bỏ qua dấu phân cách ": " nằm ngay đầu thông báo', () => {
    expect(translateMessage(dict, ': orphan', 'en')).toBe(': orphan');
  });
});
