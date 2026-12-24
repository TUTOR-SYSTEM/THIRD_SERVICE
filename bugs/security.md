# Lỗi bảo mật

Nhãn **Kiểm chứng**: `đã chạy` = đã tái hiện bằng lệnh; `đọc code` = suy ra từ mã nguồn, chưa tái hiện lúc chạy; `cần xác nhận` = phụ thuộc cấu hình hạ tầng không có trong repo.

## S-01 (Cao, nếu bucket công khai): URL công khai bỏ qua kiểm tra quyền tải file

- **Vị trí:** `src/features/uploads/upload.service.ts:190`, `:221`, `:250-254`
- **Kiểm chứng:** đọc code; cần xác nhận cấu hình bucket.
- **Mô tả:** `assertDownloadable` chỉ cho ADMIN hoặc người upload tải file, kể cả bài nộp trong `submissions/`. Nhưng `upload()` lại trả về `url = CLOUDFLARE_R2_PUBLIC_URL/<key>`. Nếu base URL này là domain public của bucket thì ai có link cũng đọc được file, không cần đăng nhập, không hết hạn.
- **Hậu quả:** link bị chuyển tiếp hoặc lọt vào log là lộ bài nộp và tài liệu vĩnh viễn (key là UUID nên khó đoán, nhưng không thu hồi được).
- **Cách sửa:** để bucket private, không trả public URL cho file riêng tư, chỉ cấp presigned URL (đã có `presignDownload`). Nếu cần URL public (ảnh đại diện) thì tách bucket hoặc prefix riêng. Kiểm tra trước xem FE, gateway, tutor có đang dùng `url` không.

## S-02 (Trung bình): third dùng credential admin của RabbitMQ

- **Vị trí:** `docker-compose.yml` (`RABBITMQ_USER`/`RABBITMQ_PASSWORD`), đối chiếu `docker/rabbitmq/init-acl.mjs`
- **Kiểm chứng:** đọc code.
- **Mô tả:** `init-acl.mjs` tạo user `third_svc` quyền tối thiểu và dùng `RABBITMQ_USER` làm tài khoản quản trị để gọi management API. Compose của third lại đưa chính tài khoản quản trị đó vào service. CLAUDE.md ghi đây là chủ ý (credential broker dùng chung).
- **Hậu quả:** nếu third bị chiếm, kẻ tấn công đọc được mọi queue (gồm payload có mật khẩu, OTP của service khác), xoá queue, tạo user.
- **Liên quan:** `../gateway/docker-compose.system.yml` (dòng 130-196) cho cả `gateway_svc`, `user_svc`, `tutor_svc`, `third_svc` kết nối bằng cùng `RABBITMQ_PASSWORD` với tài khoản admin, nên biết mật khẩu của một service là biết luôn mật khẩu admin (phát hiện khi review gateway).
- **Cách sửa:** dùng `third_svc` + `RABBITMQ_THIRD_PASSWORD`, và đặt mật khẩu riêng cho từng user service, khác mật khẩu admin.

## S-03 (Thấp): DLQ giữ mật khẩu, OTP, token dạng plaintext

- **Trạng thái:** ✅ Đã sửa (2026-12-24, chưa commit): `email.*` và `redis.set` trên khoá nhạy cảm (`session:`, `reset-password:`, `refresh:`…) bị lỗi thì ack và bỏ, không dead-letter. Cần làm trên broker: purge `third_queue.dlq` nếu còn message cũ, và xác nhận policy retention. Còn lại: `redis.del`/`redis.getdel` bị lỗi có tên khoá chứa token vẫn vào DLQ.
- **Vị trí:** `src/packages/interceptor/rmq-ack.interceptor.ts:62-67`, `src/features/email/email.service.ts:92-113`
- **Kiểm chứng:** đọc code.
- **Mô tả:** khi SMTP lỗi, `email.sendAccountCreated` (mật khẩu tạm) và `email.sendPasswordResetOtp` bị nack vào `third_queue.dlq`, nằm đó tối đa 1 giờ. Với DLQ tạo trước F-24, TTL chỉ có nếu đã chạy lệnh policy thủ công.
- **Cách sửa:** ack và bỏ (không dead-letter) các pattern `email.*`, vì message cũ không replay được (xem B-02). Xác nhận policy retention đã áp trên broker.

## S-04 (Thấp): Khoá legacy làm mất tác dụng tách khoá theo cặp

- **Vị trí:** `src/packages/helpers/rpc-keys.helper.ts:64-68`
- **Kiểm chứng:** đọc code.
- **Mô tả:** responder chấp nhận bất kỳ khoá nào nó giữ cho mọi pattern. Khi `RPC_ACTOR_SECRET` còn được đặt, service nào giữ khoá này cũng ký được mọi lệnh, gồm `role: 'ADMIN'` và `email.*`. Ngay cả khi đã bỏ khoá legacy, khoá `tutor|third` hay `third|user` vẫn ký được `role: 'ADMIN'`.
- **Cách sửa:** đặt đủ khoá theo cặp ở mọi service rồi gỡ `RPC_ACTOR_SECRET`. Muốn chặt hơn thì ràng buộc khoá nào được gọi pattern hoặc role nào.

## S-05 (Thấp): Pattern RPC không cần chữ ký vẫn mở cho mọi publisher

- **Trạng thái:** ✅ Đã sửa (2026-12-24, chưa commit, cả bốn repo): `redis.*` chuyển sang allow-list (chỉ đọc `session:*` không cần ký), `upload.owner` phải ký. Deploy `gateway`, `user`, `tutor` trước `third`.
- **Vị trí:** `src/packages/helpers/redis-keys.policy.ts:107-114`, `src/features/uploads/upload.rpc.controller.ts:113-116`
- **Kiểm chứng:** đọc code.
- **Mô tả:** ai publish được vào `third_queue` thì đọc/ghi/xoá được mọi key Redis ngoài danh sách nhạy cảm, đọc `session:*` (cần biết userId và sid), tra chủ sở hữu file qua `upload.owner`. Chính sách là deny-list nên họ key mới mặc định là mở. Các họ key hiện thấy trong `user` đều đã nằm trong danh sách.
- **Hậu quả:** dò chủ file, hoặc làm đầy Redis (64KB mỗi key, TTL tới 30 ngày).
- **Cách sửa:** chuyển sang allow-list cho key không cần ký; ký `upload.owner`.

## S-06 (Thấp): Request chưa xác thực không bị rate limit

- **Trạng thái:** ✅ Đã sửa (2026-12-24, chưa commit): `IpRateLimitGuard` chạy trước `JwtAuthGuard`, 300 request/60s mỗi IP, fail open khi Redis hỏng. Nếu third đứng sau proxy phải đặt `TRUST_PROXY`, không thì mọi người chung một giới hạn.
- **Vị trí:** `src/app.module.ts:32-43`
- **Kiểm chứng:** đọc code.
- **Mô tả:** `JwtAuthGuard` chạy trước `TokenBucketGuard`, nên request thiếu hoặc sai token bị 401 trước khi tới bộ đếm. Có thể gửi dồn token rác không giới hạn; token hợp lệ chữ ký nhưng session đã thu hồi còn kéo theo một lần gọi Redis mỗi request.
- **Cách sửa:** thêm giới hạn theo IP trước guard xác thực (hoặc ở proxy).

## S-07 (Thấp): STUDENT/TUTOR đặt tuỳ ý nút hành động trong thông báo

- **Trạng thái:** ✅ Đã sửa (2026-12-24, chưa commit): với STUDENT và TUTOR, bỏ `actionType`, `actionLabel`, `metadata` và `redirectUrl` ra ngoài; giữ đường dẫn nội bộ vì link bài tập đang dùng. Còn lại: tiêu đề và nội dung vẫn là chữ tự do; dòng đã lưu trước đó không bị sửa.
- **Vị trí:** `src/features/notification/notification.service.ts:94-109`
- **Kiểm chứng:** đọc code.
- **Mô tả:** STUDENT gửi thông báo cho gia sư được đặt `actionType: 'PAYMENT'`, `actionLabel`, `redirectUrl`, `metadata` tuỳ ý. `redirectUrl` đã bị giới hạn nội bộ/allow-list, nhưng nội dung vẫn có thể giả làm yêu cầu thanh toán của hệ thống.
- **Cách sửa:** bỏ các field này với role không tin cậy.

## Dependency

`bun audit`: 4 cảnh báo mức moderate (`minimatch`, `glob`). Các đường phụ thuộc được in ra đều đi qua công cụ dev (eslint, jest, nest CLI, c8). Sửa bằng `bun update`.
