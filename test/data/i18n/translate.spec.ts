import { translateMessage, toCodeMap, type TranslationDict } from 'src/data/i18n';

const dict: TranslationDict = {
  EMAIL_EXISTS: { vi: 'Email đã tồn tại', en: 'Email already exists' },
  VI_ONLY: { vi: 'Chỉ tiếng Việt', en: undefined as unknown as string },
};

describe('translateMessage', () => {
  it('trả về chuỗi bản địa hoá khi khớp đúng mã', () => {
    expect(translateMessage(dict, 'EMAIL_EXISTS', 'en')).toBe('Email already exists');
    expect(translateMessage(dict, 'EMAIL_EXISTS', 'vi')).toBe('Email đã tồn tại');
  });

  it('dịch phần mã của thông báo ghép "CODE: extra" và giữ nguyên hậu tố', () => {
    expect(translateMessage(dict, 'EMAIL_EXISTS: a@b.c', 'en')).toBe('Email already exists: a@b.c');
  });

  it('dùng ngôn ngữ mặc định khi thiếu ngôn ngữ được yêu cầu', () => {
    expect(translateMessage(dict, 'VI_ONLY', 'en')).toBe('Chỉ tiếng Việt');
  });

  it('giữ nguyên chuỗi thường', () => {
    expect(translateMessage(dict, 'Some raw validation text', 'en')).toBe(
      'Some raw validation text',
    );
  });

  it('không tách thông báo ghép khi mã không xác định', () => {
    expect(translateMessage(dict, 'UNKNOWN: x', 'en')).toBe('UNKNOWN: x');
  });

  it('trả về chuỗi rỗng khi thông báo rỗng hoặc bị thiếu', () => {
    expect(translateMessage(dict, undefined, 'en')).toBe('');
    expect(translateMessage(dict, '', 'en')).toBe('');
  });

  it('bỏ qua ": " ở vị trí 0 (không có mã rỗng)', () => {
    expect(translateMessage(dict, ': x', 'en')).toBe(': x');
  });
});

describe('toCodeMap', () => {
  it('ánh xạ mỗi khoá thành chính nó', () => {
    expect(toCodeMap(dict)).toEqual({ EMAIL_EXISTS: 'EMAIL_EXISTS', VI_ONLY: 'VI_ONLY' });
  });
});
