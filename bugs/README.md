# Review bug và bảo mật: third-service

Ngày: 2026-12-24. Nhánh `develop` (commit `ee8b0d9`, working tree có sẵn vài thay đổi chưa commit).

## Phạm vi

- Đã đọc: phần lớn `src/` (bootstrap, guard, interceptor, filter, 4 feature, helper chính), Docker/compose, script ACL, `recreate-db.ts`; đối chiếu một phần lời gọi từ `gateway`, `user`, `tutor`.
- Chưa đọc kỹ: nội dung các template email (chỉ rà chỗ nội suy), i18n, `schema.ts` (chỉ bảng liên quan), các seed script, `check-env.mjs`, file test.
- Không chạy app với DB/Redis/RabbitMQ/R2 thật; không đọc `.env`, `docker.env`.

## Kết quả công cụ

| Kiểm tra | Kết quả |
| --- | --- |
| `bun run typecheck` | sạch |
| `bun run lint:check` | 0 lỗi, 35 cảnh báo |
| `bun run test` | 84 suite, 832 test pass |
| `bun audit` | 4 moderate (công cụ dev) |

Test pass nhưng không phủ các tình huống dưới đây.

## Danh sách

| ID | Mức | Vấn đề |
| --- | --- | --- |
| [B-01](bugs.md) | Cao | `recreate-db.ts` xoá DB rồi mới lỗi |
| [S-01](security.md) | Cao (nếu bucket public) | Public URL bỏ qua quyền tải file |
| [B-02](bugs.md) | Trung bình | Message giao lại bị coi là replay, mất |
| [B-03](bugs.md) | Trung bình | Thông báo không người nhận thành bản ghi mồ côi |
| [B-04](bugs.md) | Trung bình | Lỗi khoá ngoại qua RPC thành 500 + DLQ |
| [S-02](security.md) | Trung bình | third dùng credential admin RabbitMQ |
| [B-05](bugs.md) | Thấp | Ảnh trong suốt thành nền đen |
| [B-06](bugs.md) | Thấp | `npm` lỗi `EOVERRIDE` |
| [B-07](bugs.md) | Thấp | Học sinh xoá được bài đã nộp |
| [S-03](security.md) | Thấp | DLQ giữ mật khẩu/OTP |
| [S-04](security.md) | Thấp | Khoá RPC legacy/chung quyền quá rộng |
| [S-05](security.md) | Thấp | Pattern RPC không ký còn mở |
| [S-06](security.md) | Thấp | Không rate limit request chưa xác thực |
| [S-07](security.md) | Thấp | Thông báo giả nút thanh toán |

## Thứ tự nên sửa

1. B-01 (rủi ro mất dữ liệu, sửa rất nhỏ).
2. Kiểm tra bucket R2 có public không (S-01).
3. B-02, B-03, B-04.
4. S-02, rồi các mục còn lại.
