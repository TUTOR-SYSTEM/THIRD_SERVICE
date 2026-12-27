/**
 * Mục lục SGK "Kết nối tri thức với cuộc sống" (bộ SGK dùng chung toàn quốc từ 2026-2027,
 * QĐ 3588/QĐ-BGDĐT), lấy từ vietjack.com ngày 2026-12-26. Không gồm chuyên đề học tập.
 * Bài được đánh số liên tục trong cả cuốn, theo thứ tự trong mảng.
 */
export type BookSeed = {
  code: string;
  subject: 'Toán' | 'Vật lý' | 'Hóa học';
  level: 10 | 11 | 12;
  chapters: { title: string; lessons: string[] }[];
};

const c = (title: string, lessons: string) => ({
  title,
  lessons: lessons
    .trim()
    .split('\n')
    .map((l) => l.trim()),
});

export const BOOKS: BookSeed[] = [
  {
    code: 'MAT-010',
    subject: 'Toán',
    level: 10,
    chapters: [
      c(
        'Mệnh đề và tập hợp',
        `Mệnh đề
        Tập hợp và các phép toán trên tập hợp`,
      ),
      c(
        'Bất phương trình và hệ bất phương trình bậc nhất hai ẩn',
        `Bất phương trình bậc nhất hai ẩn
        Hệ bất phương trình bậc nhất hai ẩn`,
      ),
      c(
        'Hệ thức lượng trong tam giác',
        `Giá trị lượng giác của một góc từ 0° đến 180°
        Hệ thức lượng trong tam giác`,
      ),
      c(
        'Vectơ',
        `Các khái niệm mở đầu
        Tổng và hiệu của hai vectơ
        Tích của một vectơ với một số
        Vectơ trong mặt phẳng tọa độ
        Tích vô hướng của hai vectơ`,
      ),
      c(
        'Các số đặc trưng của mẫu số liệu không ghép nhóm',
        `Số gần đúng và sai số
        Các số đặc trưng đo xu thế trung tâm
        Các số đặc trưng đo độ phân tán`,
      ),
      c(
        'Hàm số, đồ thị và ứng dụng',
        `Hàm số
        Hàm số bậc hai
        Dấu của tam thức bậc hai
        Phương trình quy về phương trình bậc hai`,
      ),
      c(
        'Phương pháp tọa độ trong mặt phẳng',
        `Phương trình đường thẳng
        Vị trí tương đối giữa hai đường thẳng. Góc và khoảng cách
        Đường tròn trong mặt phẳng tọa độ
        Ba đường conic`,
      ),
      c(
        'Đại số tổ hợp',
        `Quy tắc đếm
        Hoán vị, chỉnh hợp và tổ hợp
        Nhị thức Newton`,
      ),
      c(
        'Tính xác suất theo định nghĩa cổ điển',
        `Biến cố và định nghĩa cổ điển của xác suất
        Thực hành tính xác suất theo định nghĩa cổ điển`,
      ),
    ],
  },
  {
    code: 'MAT-011',
    subject: 'Toán',
    level: 11,
    chapters: [
      c(
        'Hàm số lượng giác và phương trình lượng giác',
        `Giá trị lượng giác của góc lượng giác
        Công thức lượng giác
        Hàm số lượng giác
        Phương trình lượng giác cơ bản`,
      ),
      c(
        'Dãy số. Cấp số cộng và cấp số nhân',
        `Dãy số
        Cấp số cộng
        Cấp số nhân`,
      ),
      c(
        'Các số đặc trưng đo xu thế trung tâm của mẫu số liệu ghép nhóm',
        `Mẫu số liệu ghép nhóm
        Các số đặc trưng đo xu thế trung tâm`,
      ),
      c(
        'Quan hệ song song trong không gian',
        `Đường thẳng và mặt phẳng trong không gian
        Hai đường thẳng song song
        Đường thẳng và mặt phẳng song song
        Hai mặt phẳng song song
        Phép chiếu song song`,
      ),
      c(
        'Giới hạn. Hàm số liên tục',
        `Giới hạn của dãy số
        Giới hạn của hàm số
        Hàm số liên tục`,
      ),
      c(
        'Hàm số mũ và hàm số lôgarit',
        `Lũy thừa với số mũ thực
        Lôgarit
        Hàm số mũ và hàm số lôgarit
        Phương trình, bất phương trình mũ và lôgarit`,
      ),
      c(
        'Quan hệ vuông góc trong không gian',
        `Hai đường thẳng vuông góc
        Đường thẳng vuông góc với mặt phẳng
        Phép chiếu vuông góc. Góc giữa đường thẳng và mặt phẳng
        Hai mặt phẳng vuông góc
        Khoảng cách
        Thể tích`,
      ),
      c(
        'Các quy tắc tính xác suất',
        `Biến cố hợp, biến cố giao, biến cố độc lập
        Công thức cộng xác suất
        Công thức nhân xác suất cho hai biến cố độc lập`,
      ),
      c(
        'Đạo hàm',
        `Định nghĩa và ý nghĩa của đạo hàm
        Các quy tắc tính đạo hàm
        Đạo hàm cấp hai`,
      ),
    ],
  },
  {
    code: 'MAT-012',
    subject: 'Toán',
    level: 12,
    chapters: [
      c(
        'Ứng dụng đạo hàm để khảo sát và vẽ đồ thị hàm số',
        `Tính đơn điệu và cực trị của hàm số
        Giá trị lớn nhất và giá trị nhỏ nhất của hàm số
        Đường tiệm cận của đồ thị hàm số
        Khảo sát sự biến thiên và vẽ đồ thị của hàm số
        Ứng dụng đạo hàm để giải quyết một số vấn đề liên quan đến thực tiễn`,
      ),
      c(
        'Vectơ và hệ trục tọa độ trong không gian',
        `Vectơ trong không gian
        Hệ trục tọa độ trong không gian
        Biểu thức tọa độ của các phép toán vectơ`,
      ),
      c(
        'Các số đặc trưng đo mức độ phân tán của mẫu số liệu ghép nhóm',
        `Khoảng biến thiên và khoảng tứ phân vị
        Phương sai và độ lệch chuẩn`,
      ),
      c(
        'Nguyên hàm và tích phân',
        `Nguyên hàm
        Tích phân
        Ứng dụng hình học của tích phân`,
      ),
      c(
        'Phương pháp tọa độ trong không gian',
        `Phương trình mặt phẳng
        Phương trình đường thẳng trong không gian
        Công thức tính góc trong không gian
        Phương trình mặt cầu`,
      ),
      c(
        'Xác suất có điều kiện',
        `Xác suất có điều kiện
        Công thức xác suất toàn phần và công thức Bayes`,
      ),
    ],
  },
  {
    code: 'PHY-010',
    subject: 'Vật lý',
    level: 10,
    chapters: [
      c(
        'Mở đầu',
        `Làm quen với Vật lí
        Các quy tắc an toàn trong phòng thực hành Vật lí
        Thực hành tính sai số trong phép đo. Ghi kết quả đo`,
      ),
      c(
        'Động học',
        `Độ dịch chuyển và quãng đường đi được
        Tốc độ và vận tốc
        Thực hành: Đo tốc độ của vật chuyển động
        Đồ thị độ dịch chuyển – thời gian
        Chuyển động biến đổi. Gia tốc
        Chuyển động thẳng biến đổi đều
        Sự rơi tự do
        Thực hành: Đo gia tốc rơi tự do
        Chuyển động ném`,
      ),
      c(
        'Động lực học',
        `Tổng hợp và phân tích lực. Cân bằng lực
        Định luật 1 Newton
        Định luật 2 Newton
        Định luật 3 Newton
        Trọng lực và lực căng
        Lực ma sát
        Lực cản và lực nâng
        Một số ví dụ về cách giải các bài toán thuộc phần động lực học
        Moment lực. Cân bằng của vật rắn
        Thực hành: Tổng hợp lực`,
      ),
      c(
        'Năng lượng, công, công suất',
        `Năng lượng. Công cơ học
        Công suất
        Động năng, thế năng
        Cơ năng và định luật bảo toàn cơ năng
        Hiệu suất`,
      ),
      c(
        'Động lượng',
        `Động lượng
        Định luật bảo toàn động lượng
        Thực hành: Xác định động lượng của vật trước và sau va chạm`,
      ),
      c(
        'Chuyển động tròn đều',
        `Động học của chuyển động tròn đều
        Lực hướng tâm và gia tốc hướng tâm`,
      ),
      c(
        'Biến dạng của vật rắn. Áp suất chất lỏng',
        `Biến dạng của vật rắn
        Khối lượng riêng. Áp suất chất lỏng`,
      ),
    ],
  },
  {
    code: 'PHY-011',
    subject: 'Vật lý',
    level: 11,
    chapters: [
      c(
        'Dao động',
        `Dao động điều hoà
        Mô tả dao động điều hoà
        Vận tốc, gia tốc trong dao động điều hoà
        Bài tập về dao động điều hoà
        Động năng. Thế năng. Sự chuyển hoá năng lượng trong dao động điều hoà
        Dao động tắt dần. Dao động cưỡng bức. Hiện tượng cộng hưởng
        Bài tập về sự chuyển hoá năng lượng trong dao động điều hoà`,
      ),
      c(
        'Sóng',
        `Mô tả sóng
        Sóng ngang. Sóng dọc. Sự truyền năng lượng của sóng cơ
        Thực hành: Đo tần số của sóng âm
        Sóng điện từ
        Giao thoa sóng
        Sóng dừng
        Bài tập về sóng
        Thực hành: Đo tốc độ truyền âm`,
      ),
      c(
        'Điện trường',
        `Lực tương tác giữa hai điện tích
        Khái niệm điện trường
        Điện trường đều
        Thế năng điện
        Điện thế
        Tụ điện`,
      ),
      c(
        'Dòng điện, mạch điện',
        `Cường độ dòng điện
        Điện trở. Định luật Ôm
        Nguồn điện
        Năng lượng và công suất điện
        Thực hành: Đo suất điện động và điện trở trong của pin điện hoá`,
      ),
    ],
  },
  {
    code: 'PHY-012',
    subject: 'Vật lý',
    level: 12,
    chapters: [
      c(
        'Vật lí nhiệt',
        `Cấu trúc của chất. Sự chuyển thể
        Nội năng. Định luật I của nhiệt động lực học
        Nhiệt độ. Thang nhiệt độ – nhiệt kế
        Nhiệt dung riêng
        Nhiệt nóng chảy riêng
        Nhiệt hoá hơi riêng
        Bài tập về vật lí nhiệt`,
      ),
      c(
        'Khí lí tưởng',
        `Mô hình động học phân tử chất khí
        Định luật Boyle
        Định luật Charles
        Phương trình trạng thái của khí lí tưởng
        Áp suất khí theo mô hình động học phân tử. Quan hệ giữa động năng phân tử và nhiệt độ
        Bài tập về khí lí tưởng`,
      ),
      c(
        'Từ trường',
        `Từ trường
        Lực từ tác dụng lên dây dẫn mang dòng điện. Cảm ứng từ
        Từ thông. Hiện tượng cảm ứng điện từ
        Máy phát điện xoay chiều
        Ứng dụng hiện tượng cảm ứng điện từ
        Điện từ trường. Mô hình sóng điện từ
        Bài tập về từ trường`,
      ),
      c(
        'Vật lí hạt nhân',
        `Cấu trúc hạt nhân
        Phản ứng hạt nhân và năng lượng liên kết
        Hiện tượng phóng xạ
        Công nghiệp hạt nhân
        Bài tập về vật lí hạt nhân`,
      ),
    ],
  },
  {
    code: 'CHE-010',
    subject: 'Hóa học',
    level: 10,
    chapters: [
      c(
        'Cấu tạo nguyên tử',
        `Thành phần của nguyên tử
        Nguyên tố hóa học
        Cấu trúc lớp vỏ electron nguyên tử
        Ôn tập chương 1`,
      ),
      c(
        'Bảng tuần hoàn các nguyên tố hóa học và định luật tuần hoàn',
        `Cấu tạo của bảng tuần hoàn các nguyên tố hóa học
        Xu hướng biến đổi một số tính chất của nguyên tử các nguyên tố trong một nhóm
        Xu hướng biến đổi thành phần và một số tính chất của hợp chất trong một chu kì
        Định luật tuần hoàn. Ý nghĩa của bảng tuần hoàn các nguyên tố hóa học
        Ôn tập chương 2`,
      ),
      c(
        'Liên kết hóa học',
        `Quy tắc octet
        Liên kết ion
        Liên kết cộng hóa trị
        Liên kết hydrogen và tương tác van der Waals
        Ôn tập chương 3`,
      ),
      c(
        'Phản ứng oxi hóa - khử',
        `Phản ứng oxi hóa - khử
        Ôn tập chương 4`,
      ),
      c(
        'Năng lượng hóa học',
        `Biến thiên enthalpy trong các phản ứng hóa học
        Ôn tập chương 5`,
      ),
      c(
        'Tốc độ phản ứng',
        `Tốc độ phản ứng
        Ôn tập chương 6`,
      ),
      c(
        'Nguyên tố nhóm halogen',
        `Nhóm halogen
        Hydrogen halide. Muối halide
        Ôn tập chương 7`,
      ),
    ],
  },
  {
    code: 'CHE-011',
    subject: 'Hóa học',
    level: 11,
    chapters: [
      c(
        'Cân bằng hoá học',
        `Khái niệm về cân bằng hoá học
        Cân bằng trong dung dịch nước
        Ôn tập chương 1`,
      ),
      c(
        'Nitrogen – sulfur',
        `Nitrogen
        Ammonia. Muối ammonium
        Một số hợp chất của nitrogen với oxygen
        Sulfur và sulfur dioxide
        Sulfuric acid và muối sulfate
        Ôn tập chương 2`,
      ),
      c(
        'Đại cương về hoá học hữu cơ',
        `Hợp chất hữu cơ và hoá học hữu cơ
        Phương pháp tách biệt và tinh chế hợp chất hữu cơ
        Công thức phân tử hợp chất hữu cơ
        Cấu tạo hoá học hợp chất hữu cơ
        Ôn tập chương 3`,
      ),
      c(
        'Hydrocarbon',
        `Alkane
        Hydrocarbon không no
        Arene (Hydrocarbon thơm)
        Ôn tập chương 4`,
      ),
      c(
        'Dẫn xuất halogen - alcohol - phenol',
        `Dẫn xuất halogen
        Alcohol
        Phenol
        Ôn tập chương 5`,
      ),
      c(
        'Hợp chất carbonyl - carboxylic acid',
        `Hợp chất carbonyl
        Carboxylic acid
        Ôn tập chương 6`,
      ),
    ],
  },
  {
    code: 'CHE-012',
    subject: 'Hóa học',
    level: 12,
    chapters: [
      c(
        'Ester - lipid',
        `Ester - Lipid
        Xà phòng và chất giặt rửa
        Ôn tập chương 1`,
      ),
      c(
        'Carbohydrate',
        `Giới thiệu về carbohydrate. Glucose và fructose
        Saccharose và maltose
        Tinh bột và cellulose
        Ôn tập chương 2`,
      ),
      c(
        'Hợp chất chứa nitrogen',
        `Amine
        Amino acid và peptide
        Protein và enzyme
        Ôn tập chương 3`,
      ),
      c(
        'Polymer',
        `Đại cương về polymer
        Vật liệu polymer
        Ôn tập chương 4`,
      ),
      c(
        'Pin điện và điện phân',
        `Thế điện cực và nguồn điện hoá học
        Điện phân
        Ôn tập chương 5`,
      ),
      c(
        'Đại cương về kim loại',
        `Cấu tạo và liên kết trong tinh thể kim loại
        Tính chất vật lí và tính chất hoá học của kim loại
        Kim loại trong tự nhiên và phương pháp tách kim loại
        Hợp kim
        Sự ăn mòn kim loại
        Ôn tập chương 6`,
      ),
      c(
        'Nguyên tố nhóm IA và nhóm IIA',
        `Nguyên tố nhóm IA
        Nguyên tố nhóm IIA
        Ôn tập chương 7`,
      ),
      c(
        'Sơ lược về dãy kim loại chuyển tiếp thứ nhất và phức chất',
        `Đại cương về kim loại chuyển tiếp dãy thứ nhất
        Sơ lược về phức chất
        Một số tính chất và ứng dụng của phức chất
        Ôn tập chương 8`,
      ),
    ],
  },
];
