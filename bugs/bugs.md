# Lỗi chức năng

Nhãn **Kiểm chứng**: `đã chạy` = đã tái hiện bằng lệnh; `đọc code` = suy ra từ mã nguồn, chưa tái hiện lúc chạy.

## B-01 (Cao): `recreate-db.ts` xoá sạch DB rồi mới lỗi

- **Vị trí:** `scripts/recreate-db.ts:90`
- **Kiểm chứng:** đã kiểm tra: không có `drizzle.config.ts`, `drizzle-kit` không nằm trong `package.json`. Script chưa được chạy.
- **Mô tả:** script DROP toàn bộ bảng và enum trong `public`, sau đó gọi `drizzle-kit push --config=drizzle.config.ts`. File này không tồn tại nên bước dựng lại schema thất bại.
- **Hậu quả:** DB dùng chung của cả 4 service bị trống, mất dữ liệu. `--confirm-db` không cứu được vì người chạy tin là DB sẽ được dựng lại.
- **Cách sửa:** xoá script, hoặc thay bước push bằng migration Prisma của `../tutor` và kiểm tra điều kiện này **trước** khi DROP.

## B-02 (Trung bình): Message được giao lại sau crash bị chặn như replay rồi mất

- **Vị trí:** `rpc-signature.interceptor.ts:53-59`, `rpc-identity.interceptor.ts:45-51`, `rmq-ack.interceptor.ts:35-43`, đăng ký ở `main.ts:117-121`
- **Kiểm chứng:** đọc code, chưa tái hiện.
- **Trạng thái:** ✅ Đã sửa (2026-12-24, chưa commit). Marker có hai trạng thái `p:<số lần>` và `done`; message `redelivered` chưa `done` được chạy lại (vẫn kiểm MAC, nhận chữ ký tới 24 giờ), tối đa 3 lần rồi vào DLQ. Đã chạy `typecheck`, `test` (842) và thử script Lua trên Redis thật; chưa thử kill process với RabbitMQ thật. Còn lại: message chưa từng được giao mà nằm trong queue quá 5 phút (third ngừng lâu) vẫn bị từ chối và bỏ; replay từ DLQ vẫn không được (đã sửa comment). Phần mô tả dưới đây là hành vi trước khi sửa.

### Nguyên nhân

Queue dùng ack thủ công (`noAck: false`): message chỉ bị xoá khi third ack, chết trước đó thì RabbitMQ giao lại. Nhưng chống replay lại đánh dấu token "đã dùng" (`SET NX`, TTL 600 giây) **trước** khi handler chạy. Dấu này chỉ nói "đã nhận", không nói "đã làm xong".

### Kịch bản (gửi mail qua `email.*`)

1. Service gọi ký message và đẩy vào `third_queue`.
2. third nhận, kiểm chữ ký đúng, ghi `rpc-replay:sig:<hash>` vào Redis.
3. Handler đang gửi SMTP thì process chết (redeploy, OOM). Chưa ack, mail chưa đi.
4. RabbitMQ giao lại đúng message đó cho process mới.
5. Bị từ chối 403: còn trong 5 phút thì `FORBIDDEN_RPC_REPLAY`, quá 5 phút thì `FORBIDDEN_RPC_SIGNATURE` (chữ ký hết hạn).
6. `RmqAckInterceptor` coi 4xx là lỗi vĩnh viễn nên **ack**. Message bị xoá, không vào DLQ, chỉ còn một dòng warn `Dropped message ... (client error 403)`.

### Phạm vi

- Message có chữ ký: `email.*`, `redis.*` trên họ khoá nhạy cảm.
- Message có identity seal (mang `userId` hoặc `role`), ví dụ `notification.create`: lỗi tương tự với `FORBIDDEN_RPC_IDENTITY` khi quá hạn.
- Message không thuộc hai loại trên được chạy lại bình thường.
- `prefetchCount: 10` nên một lần crash có thể mất tới 10 message đang xử lý.

### Replay từ DLQ cũng không được

Handler lỗi 5xx thì message vào DLQ (giữ 1 giờ). Đẩy lại vào queue: trong 5 phút bị coi là replay, sau 5 phút chữ ký hết hạn. Cả hai đều 403 rồi ack, tức là thao tác replay **xoá luôn** message. Comment ở `rmq-dead-letter.helper.ts` nói DLQ để "inspected and replayed" là không đúng với message có ký.

### Cách sửa

- Lưu hai trạng thái: `processing` (TTL ngắn) khi nhận, `done` sau khi handler thành công.
- Message có cờ `redelivered` và chưa `done`: cho chạy lại. Vẫn phải kiểm MAC, nhưng **bỏ kiểm hạn 5 phút**, nếu không giao lại muộn vẫn mất.
- Đã `done`: ack và bỏ qua, để không gửi mail hai lần.
- Đánh đổi: chết giữa lúc gửi xong và lúc ghi `done` thì gửi trùng (chấp nhận được với at-least-once).
- Cần giới hạn số lần chạy lại, tránh message làm sập process lặp vô hạn.
- Replay từ DLQ là việc riêng (không có cờ `redelivered`): cần quy trình ký lại, hoặc sửa comment là DLQ chỉ để xem.

## B-03 (Trung bình): Thông báo không có người nhận thành bản ghi "mồ côi"

- **Trạng thái:** ✅ Đã sửa (2026-12-24, chưa commit). Tạo thông báo không có người nhận trả 400 `NOTIFICATION_NO_RECIPIENT`, không lưu gì; đã thêm bản dịch ở third và gateway. `bun run test` (833 test) và `typecheck` sạch; chưa thử với app/DB thật. Còn lại: các dòng `user_id = null` cũ trong DB chưa dọn; `createInternal` (chưa nơi nào gọi) vẫn bỏ qua kiểm tra này.
- **Vị trí:** `notification.service.ts:81-85`, `notification.repository.ts:134-140`, `:161-168`, `:187-192`
- **Kiểm chứng:** đọc code.
- **Mô tả:** ADMIN tạo `SYSTEM` không kèm `userId/studentId/classId`, hoặc gửi cho lớp rỗng, thì lưu một dòng `user_id = null` và trả 201.
- **Hậu quả:** không ai nhận được. Người gửi thấy nó trong `getAll` nhưng `getById` trả 404, không xoá được, `markAllAsRead` không tác động nên mãi là chưa đọc.
- **Cách sửa:** trả 400 khi không có người nhận (hoặc fan-out thật nếu ý định là broadcast).

## B-04 (Trung bình): Lỗi khoá ngoại qua RPC thành 500 và vào DLQ

- **Trạng thái:** ✅ Đã sửa cho `notification.create` (2026-12-24, chưa commit): kiểm `senderId`/`userId`/`studentId` có trong `users` và `classId` có trong `classes` trước khi ghi, thiếu thì trả 400. `RpcExceptionFilter` vẫn không ánh xạ mã Postgres, nên lỗi ràng buộc khác (hoặc bản ghi bị xoá ngay giữa lúc kiểm và ghi) vẫn thành 500 + DLQ.
- **Vị trí:** `src/packages/filters/rpc-exception.filter.ts:63-76`, đối chiếu `error.interceptor.ts:43-56`
- **Kiểm chứng:** đọc code.
- **Mô tả:** HTTP ánh xạ lỗi Postgres `23503/23505/23502/23514` thành 400/409. RPC không ánh xạ.
- **Hậu quả:** `notification.create` với `userId` không tồn tại trả "Internal server error" và bị nack vào DLQ, trong khi cùng request qua HTTP trả 400.
- **Cách sửa:** tách hàm ánh xạ constraint ra helper, dùng cho cả filter RPC và `RmqAckInterceptor`.

## B-05 (Thấp): Ảnh PNG/WebP trong suốt bị biến thành nền đen

- **Trạng thái:** ✅ Đã sửa nền đen (2026-12-24, chưa commit): vùng trong suốt được đổ nền trắng. GIF động vẫn chỉ còn khung đầu, chờ quyết định có cho phép GIF không. Ảnh đã tải lên trước đó không được sửa lại.
- **Vị trí:** `upload.service.ts:197-202`
- **Kiểm chứng:** đã chạy: pixel trắng trong suốt qua đúng pipeline này cho ra `0 0 0`.
- **Mô tả:** chuyển sang JPEG mà không `flatten`. GIF động cũng chỉ còn khung đầu.
- **Cách sửa:** thêm `.flatten({ background: '#ffffff' })` trước `.jpeg()`; quyết định có cho phép GIF không.

## B-06 (Thấp): `package.json` làm lệnh npm lỗi `EOVERRIDE`

- **Trạng thái:** ✅ Đã sửa (2026-12-24, chưa commit): dependency `multer` đổi thành `^2.5.0` trong `package.json` và `bun.lock`.
- **Vị trí:** `package.json:45` (override `multer ^2.5.0`) và `:64` (dependency `multer ^2.4.0`)
- **Kiểm chứng:** đã chạy: `npm ls`, `npx tsc` báo `EOVERRIDE`. `npm run` và `bun` vẫn chạy.
- **Cách sửa:** đổi dependency thành `^2.5.0`.

## B-07 (Thấp, cần quyết định nghiệp vụ): Học sinh xoá được bài đã nộp

- **Trạng thái:** ✅ Đã sửa (2026-12-24, chưa commit, cả `third`, `tutor`, `gateway`): thêm trạng thái `GRADING` (`PATCH /exercise/:id/start-grading`). STUDENT chỉ xoá được file đã nộp khi bài ở `GRADING`; file chưa gắn vào bài nào vẫn xoá được. Cần chạy migration `20261224000000_exercise_grading_status` của tutor trước khi deploy. Còn lại: bản ghi bài tập vẫn giữ key của file đã xoá.
- **Vị trí:** `upload.service.ts:346-354`
- **Kiểm chứng:** đọc code.
- **Mô tả:** `DELETE /upload/delete/:key` cho người upload xoá file bất kỳ lúc nào, third không biết bài đã chấm hay hết hạn. Bản ghi bên tutor có thể trỏ tới file không còn.
- **Cách sửa:** nếu không mong muốn, chặn STUDENT xoá `submissions/` ở third hoặc đi qua tutor để kiểm tra trước.
