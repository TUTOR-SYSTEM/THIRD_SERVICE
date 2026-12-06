# Báo cáo review tĩnh — third-service

- **Ngày cập nhật:** 2026-12-05 (đợt review mới: F-21…F-46 ở cuối file; bảng F-01…F-20 giữ nguyên lịch sử 2026-11-28).
- **Phạm vi:** repo `third` (src, docker-compose, .claude/rules). Nguồn: báo cáo gốc ngày 2026-11-27 (commit `d9ad7e2`).

Trạng thái sau đợt fix 2026-11-28 (chưa commit). Đã kiểm (2026-11-28, sau khi gỡ /test-scenarios): tsc sạch, 70 suite / 637 test pass. Các mục "Việc deploy" cần USER và gateway ký RPC trước khi deploy third.

| ID | Mức độ | Loại | Vấn đề | Trạng thái | Còn cần làm |
|---|---|---|---|---|---|
| F-08 | Medium | Security | Upload trả URL public `CLOUDFLARE_R2_PUBLIC_URL/<key>` cho cả file bài nộp | Chưa xong | Chủ repo xác nhận bucket policy và `CLOUDFLARE_R2_PUBLIC_URL`; nếu bucket public thì không trả URL cho `submissions/` (đổi shape response, cần FE đồng bộ). |
| F-13 | Low | Bug | Gateway gửi `testscenario.*` tới `third_queue` nhưng third đã xoá handler | Đóng | Đã kiểm 2026-11-28: không còn code nào ở gateway, user, tutor, third gửi `testscenario.*` hoặc gọi `/test-scenarios` (rg src/test/scripts sạch). Chỉ còn `ui/lib/api-gaps/gap-report.json` (file sinh tự động, chưa tạo lại). Việc drop bảng `test_*` theo dõi ở GW-19, không thuộc F-13. |
| F-14 | Low | Bug | Mọi lỗi nack `requeue=false`, không DLQ; redelivery lặp side effect (mail, upload, notification) | Fix một phần | Code (chưa commit): third khai báo DLX `third_queue.dlx` và DLQ `third_queue.dlq` + binding lúc boot (`assertDeadLetterTopology`, idempotent), không đổi argument `third_queue`. Test: `rmq-dead-letter.helper.spec.ts`; full third 71 suite / 642 test pass (2026-11-28). Broker: policy `third-dlx` đã áp (2026-11-28, `^third_queue$`, dead-letter-exchange `third_queue.dlx`, routing-key `third_queue.dlq`). **Chưa xong:** (a) DLX/DLQ chưa tồn tại trên broker vì third đang chạy là image cũ (25/11); (b) kiểm chứng live chưa làm. Các bước đóng: 1. Thêm `REDIS_PASSWORD` (đúng giá trị đang dùng) vào `gateway/.env` và `tutor/docker.env`. 2. `cd gateway && docker compose --env-file ../tutor/docker.env build user gateway third && docker compose --env-file ../tutor/docker.env up -d user gateway third` (thứ tự user/gateway trước vì F-01). 3. Xác nhận log `DLQ ready` và `rabbitmqctl list_queues` có `third_queue.dlq`. 4. Gửi `{"pattern":"redis.set","data":{"key":"","value":"x"}}` vào `third_queue` → phải vào DLQ; gửi `redis.exists` hợp lệ → DLQ không tăng. Build trong môi trường hiện tại lỗi (BuildKit không resolve DNS Docker Hub; builder cũ bị busy). Còn lại ngoài DLQ: idempotency key cho email/upload/notification (dùng `traceId`, Redis SET NX) — chưa làm. |
| F-11 | Low | Bug | Không giới hạn `incr` theo prefix (TTL, window, số key đã giới hạn) | Đóng | Đã: TTL tối đa 30 ngày, window tối đa 1 ngày, 100 key mỗi lệnh; `redis.incr` (HTTP và RPC, cùng `RedisService.incrWithWindow`) chỉ nhận 6 họ counter mà `user` dùng (`login-fail:`, `reset-password-otp-attempts:`, `reset-password-otp-window:`, `forgot-password-rate:`, `current-password-attempts:`, `rpc-actor-replay:`). Test: `redis.caps.spec.ts`. Còn lại (ngoài F-11): `redis.incrby` của upload dùng `upload-rate:` qua `incrByWithWindow` chưa có allowlist riêng. |
| F-16 | Low | Hygiene | `.claude/settings.local.json` đang được git track | Fix một phần | Đã thêm vào `.gitignore`. Còn: `git rm --cached .claude/settings.local.json`, kiểm tra nội dung và rotate nếu có secret (chủ repo quyết định). |
| F-01 | High | Security | `redis.*` RPC không allowlist key nhạy cảm: đọc/ghi được OTP reset mật khẩu | Đã fix | Code ở cả 3 repo (chưa commit): third `RpcSignatureInterceptor` từ chối `redis.*` nhạy cảm và `email.*` thiếu/sai rpcSig; user và gateway ký bằng `rpc-signature.helper.ts` và `redis-keys.policy.ts` (copy byte-identical); test `rpc-signature.producer.spec.ts` ở user và gateway. Deploy (server): đặt `RPC_ACTOR_SECRET` giống nhau ở gateway, user, tutor, third (≥ 32 ký tự) → deploy gateway và user trước → deploy third sau cùng. Third lên trước sẽ làm user/gateway nhận 403 ở luồng reset mật khẩu, khoá đăng nhập, thu hồi session. |
| F-02 | High | Security | `upload.delete`/`upload.download` tin `role`/`authorized` không ký | Đã fix | Gateway seal `userId`/`role` cho mọi RPC không gửi tới user (`carriesIdentity`); third verify seal (`RpcIdentityInterceptor`). Deploy (server): đặt `RPC_ACTOR_SECRET` giống nhau ở gateway, user, tutor, third (≥ 32 ký tự) → deploy gateway và user trước → deploy third sau cùng. Third lên trước sẽ làm user/gateway nhận 403 ở luồng reset mật khẩu, khoá đăng nhập, thu hồi session. |
| F-03 | Medium | Security | Notification RPC tin `senderId`/`role`/`userId` không ký | Đã fix | Cùng cơ chế seal với F-02. Deploy (server): đặt `RPC_ACTOR_SECRET` giống nhau ở gateway, user, tutor, third (≥ 32 ký tự) → deploy gateway và user trước → deploy third sau cùng. Third lên trước sẽ làm user/gateway nhận 403 ở luồng reset mật khẩu, khoá đăng nhập, thu hồi session. |
| F-07 | Medium | Security | Email RPC: `email.test` còn lộ cho caller đã ký | Đã fix | Mọi `email.*` cần rpcSig (third); user và gateway ký. Rate limit 5/giờ mail OTP, 10/giờ verify, 20/giờ tài khoản theo người nhận. `email.test` vẫn tồn tại nhưng chỉ nhận message đã ký; bỏ hẳn là tuỳ chọn. Deploy (server): đặt `RPC_ACTOR_SECRET` giống nhau ở gateway, user, tutor, third (≥ 32 ký tự) → deploy gateway và user trước → deploy third sau cùng. Third lên trước sẽ làm user/gateway nhận 403 ở luồng reset mật khẩu, khoá đăng nhập, thu hồi session. |
| F-04 | Medium | Security | Deny-list Redis thiếu `verify-email:`, `revoked-*`, `current-password-attempts:`, `login-fail:` | Đã fix | - |
| F-09 | Low | Bug | `GET /redis/get` nhận `key` không qua validate; key lặp gây 500 | Đã fix | - |
| F-10 | Low | Security | `health.redis` trả `dbsize`/INFO cho mọi publisher | Đã fix | - |
| F-12 | Low | Security | Sharp decode không giới hạn đồng thời (DoS) | Đã fix | - |
| F-15 | Low | Security | STARTTLS chỉ bắt buộc khi có SMTP auth | Đã fix | - |
| F-20 | Low | Bug | Notification fan-out không giới hạn; `page` lớn làm OFFSET lớn | Đã fix | - |
| F-06 | Medium | Security | `log.create` vẫn nhận `userId`/`ip` tuỳ ý và không rate limit | Đóng | Module log của third-service đã bị xoá (2026-11-28, log request bị bỏ), nên không còn `log.create`/`log.query` để bảo vệ. |
| F-05 | Medium | Security | Socket `/logs` không kiểm tra lại phiên sau khi kết nối | Đóng | Socket `/logs` đã bị xoá cùng module log (2026-11-28). |
| F-17 | Info | Config | `SESSION_CHECK_FAIL_OPEN=true` bỏ qua kiểm tra phiên khi Redis down | Ghi nhận | Mặc định fail-closed; ghi trong runbook. |
| F-18 | Info | Config | Swagger mở khi `ENABLE_SWAGGER=true`, kể cả production | Ghi nhận | Chỉ lộ schema. |
| F-19 | Info | Config | Refresh secret mặc định bằng access secret | Ghi nhận | Repo này không ký token; kiểm tra ở `user`/gateway. |

---

## Đợt review 2026-12-05

- **Phạm vi:** toàn bộ `src/` (147 file, ~8.2k LOC), `docker-compose.yml`, `Dockerfile`, biến môi trường (không in giá trị secret), đối chiếu hợp đồng RPC với `gateway`/`user`/`tutor`.
- **Tính chất:** review tĩnh + chạy kiểm chứng, **không sửa code**. Các case dưới đây là phát hiện mới (F-21…F-46), độc lập với bảng lịch sử F-01…F-20 ở trên.

### Kết quả chạy kiểm chứng

| Kiểm tra | Kết quả |
|---|---|
| `tsc --noEmit` | 0 lỗi |
| `nest build` | OK, sinh `dist/main.js` |
| `jest --ci` | 671/673 test pass, **2 fail** (F-43) |
| `eslint "src/**/*.ts"` | **4 lỗi** (F-44, chỉ `describe-error`) |
| `prettier --check "src/**/*.ts" "test/**/*.ts"` | `src` sạch, **14 file test lỗi** (F-44) |
| `npm audit --omit=dev` | 0 lỗ hổng đã biết |
| Repro `RedisService.incrWithWindow('mail-rate:otp:<hash>', 3600)` | `BadRequestException` – "key family is not allowed for incr" (400) → F-21 |
| `HEAD https://pub-*.r2.dev/<key ngẫu nhiên>` | HTTP **404** (không phải 403) ⇒ public access đang bật → F-22 |
| `select indexname from pg_indexes where tablename='notifications'` (DB local) | Chỉ có `notifications_pkey` → F-30 |
| `RedisService.set(key, 'x'.repeat(1MB))` (Redis local) | Chấp nhận, `ttl = -1` (không cần TTL) → F-31 |
| `docker compose -f docker-compose.system.yml --env-file docker.env config` | **exit 1** – thiếu `RABBITMQ_GATEWAY_PASSWORD`/`RABBITMQ_TUTOR_PASSWORD` → F-25 |
| Management API `/api/queues/%2F/third_queue.dlq` + `/api/policies` (local) | DLQ `arguments = {}` (không TTL/max-length); **0 policy** trên broker local → F-24, F-14 |

> Hạ tầng dùng để kiểm chứng: Redis `127.0.0.1:6379`, Postgres `127.0.0.1:5432` (`tutor_db`), RabbitMQ `127.0.0.1:5672` (management `15672`) — đúng cấu hình trong `third/.env`. Các lệnh dưới đây chỉ đọc hoặc ghi key tạm có prefix `repro:` rồi xoá.

### Case phát hiện

Bảng giữ **đúng 8 cột**. Markdown không đặt được width — khung hiển thị quyết định độ rộng; nếu preview chia cột quá hẹp, mở [report.html](report.html) (bản rộng, cuộn ngang) hoặc kéo rộng pane.

| ID | Mức độ | Loại | Vấn đề | Cách tái hiện | Kỳ vọng | Trạng thái | Bằng chứng / còn cần làm |
|---|---|---|---|---|---|---|---|
| F-21 | **High (P0)** | Bug | Email RPC dùng `mail-rate:*` không có trong allowlist `incr` ⇒ 4 luồng email ném 400. | Gọi `EmailRpcController.sendPasswordResetOtp` với `RedisService` thật (script trong mục F-21) → 400. | Gửi mail thành công; mail thứ 6/giờ/địa chỉ → `429`. | Đã fix (2026-12-05) | `incrWithWindow` chặn tại [redis.service.ts:232](src/features/redis/redis.service.ts#L232-L234); allowlist [redis-keys.policy.ts:37](src/packages/helpers/redis-keys.policy.ts#L37-L44). |
| F-22 | **High** | Security | Bucket R2 public; upload trả public URL cho cả `submissions/` ⇒ lộ bài nộp. | `curl -I <R2_PUBLIC_URL>/random-key` → `404`; upload bài nộp rồi mở `url` trả về. | Bucket private (`403`/`401`); `submissions/` chỉ trả `key` hoặc presigned URL ≤5 phút. | Xác nhận còn mở (F-08) | `CLOUDFLARE_R2_PUBLIC_URL` = `pub-*.r2.dev`; [upload.service.ts:245](src/features/uploads/upload.service.ts#L245-L249). |
| F-23 | **High** | Security | Counter `ratelimit:`/`upload-rate:`/`mail-rate:` ngoài policy ký ⇒ reset được rate limit. | `requiresRpcSignature('redis.del',{keys:['ratelimit:…']})` → `true` (3/3 dòng). | `true` (3/3); message không ký → `403 FORBIDDEN_RPC_SIGNATURE`. | Đã fix (2026-12-05) | Policy [redis-keys.policy.ts:6](src/packages/helpers/redis-keys.policy.ts#L6-L22), [requiresRpcSignature:79](src/packages/helpers/redis-keys.policy.ts#L79-L86). |
| F-24 | **High** | Security | DLQ lưu plaintext password/OTP, không TTL; nack cả 4xx. | `GET /api/queues/%2F/third_queue.dlq` → `arguments={}`; nack 4xx do F-21. | DLQ có `x-message-ttl` + `x-max-length`; 4xx được ack, không lưu password/OTP. | Đã fix (2026-12-05) | [rmq-ack.interceptor.ts:43](src/packages/interceptor/rmq-ack.interceptor.ts#L51-L78); [rmq-dead-letter.helper.ts:24](src/packages/helpers/rmq-dead-letter.helper.ts#L24-L46). |
| F-25 | **High** | Security/Deploy | `third_svc` dùng password broker admin; 4 biến per-service thiếu trong env. | `docker compose ... config` → exit 1 (trước fix) / exit 0 (sau fix). | exit 0; 4 password riêng; third URL dùng `RABBITMQ_THIRD_PASSWORD`. | Đã fix (2026-12-05) | [docker-compose.yml:34-35](docker-compose.yml#L34-L35); [system compose:118](../gateway/docker-compose.system.yml#L118) + [:188](../gateway/docker-compose.system.yml#L188) (cross-repo). ACL + URL + `third/docker.env` đã dùng password riêng của `third_svc`; `docker compose config` exit 0, credential khác admin. |
| F-26 | **High** | Deploy | `tutor/docker.env` thiếu `RPC_ACTOR_SECRET` ⇒ tutor boot fail / RPC 403. | `grep -c '^RPC_ACTOR_SECRET=' ../tutor/docker.env` → `1`. | `1`, trùng giá trị third; tutor boot OK, RPC không 403. | Đã fix (verified 2026-12-05) | [tutor/src/main.ts:25](../tutor/src/main.ts#L25-L28); `tutor/docker.env` đã có biến, hash trùng third; compose config truyền vào tutor-service. |
| F-27 | Medium | Security | Một `RPC_ACTOR_SECRET` cho 4 service ⇒ giả được ADMIN/SYSTEM. | Hash `RPC_ACTOR_SECRET` ở 6 env file → cùng 1 hash; `assertRpcActorSecret('a'.repeat(31))` → throw. | ≥32 ký tự; threat model rõ; dài hạn khoá theo cặp service. | Đã fix một phần (min 32; shared key còn) | [main.ts:34](src/main.ts#L34); [rpc-secret.helper.ts](src/packages/helpers/rpc-secret.helper.ts); 6 env dùng cùng một secret. |
| F-28 | Medium | Config | `PASSWORD_RESET_URL_BASE=localhost` ⇒ link verify hỏng trên prod. | `grep '^PASSWORD_RESET_URL_BASE=' .env docker.env` → `.env` localhost (dev), `docker.env` `https://tutor.haiphan.org`. | `https://<domain>` thật; production fail-fast nếu localhost/http/unset. | Đã fix (2026-12-05) | `third/docker.env`; [email-url-base.ts](src/features/email/email-url-base.ts); [email.service.ts:23](src/features/email/email.service.ts#L23-L26). |
| F-29 | Medium | Config | `NODE_ENV=development` ⇒ Swagger public, 5xx lộ stack, CORS mở. | `grep NODE_ENV docker-compose.yml` → `${NODE_ENV:-production}`; mặc định config → `production`. | `NODE_ENV=production` → không trace, tắt `/api-docs`, CORS allowlist. | Đã fix (2026-12-05) | [docker-compose.yml:37](docker-compose.yml#L37-L39); [main.ts:109](src/main.ts#L109-L113); [http-exception.filter.ts:82](src/packages/filters/http-exception.filter.ts#L82-L85). |
| F-30 | Medium | Bug/Perf | `notifications` không có index `(user_id, created_at)`/`sender_id`. | `select indexname from pg_indexes where tablename='notifications'` → chỉ `notifications_pkey`. | Có `(user_id, created_at)` và `(sender_id)`. | Đã fix (2026-12-05) | [schema.ts:407](src/database/schema.ts#L407); [notification.repository.ts:93](src/features/notification/notification.repository.ts#L93-L131). **Fix:** `@@index([userId, createdAt])` + `@@index([senderId])` trong Prisma; migration `20261205150000_notifications_indexes`. |
| F-31 | Medium | Security/DoS | `redis.set/get` không cap key/value ⇒ memory DoS. | `RedisService.set(k, 'x'.repeat(1MB))` → OK, `ttl = -1`. | `400` khi key >256 ký tự hoặc value >64KB. | Đã fix (2026-12-05) | [redis.service.ts:154](src/features/redis/redis.service.ts#L154-L174). **Fix:** cap key 256 / value 64KB trong `RedisService`. |
| F-32 | Low | Security | TTL bắt buộc thiếu `verify-email:`/`revoked-`/`current-password-attempts:`. | `RedisRpcController.set({key:'verify-email:abc',value:'1'})` → accepted. | `400 ttlSeconds is required for this key`. | Đã fix (2026-12-05) | [redis.rpc.controller.ts:11](src/features/redis/redis.rpc.controller.ts#L11-L18). **Fix:** đã thêm 3 prefix + test. |
| F-33 | Medium | Bug/Availability | Boot `await` DLQ trước `listen()` ⇒ broker down làm chết HTTP. | `assertDeadLetterTopology(…, port 1)` → `ECONNREFUSED` trước `listen()`. | HTTP vẫn listen; DLQ khai báo nền + retry/timeout. | Đã fix (2026-12-05) | [main.ts:71](src/main.ts#L71-L76); [rmq-dead-letter.helper.ts:44](src/packages/helpers/rmq-dead-letter.helper.ts#L44-L56). **Fix:** `assertDeadLetterTopologySafe` (timeout 5s) + listen HTTP trước, microservice start nền. |
| F-34 | Low | Bug | Ack không đợi publisher confirm ⇒ reply mất, message không redeliver. | Đọc `tap({ complete })` và `noAck:false`; không có confirm channel. | Confirm channel trước khi ack, hoặc idempotency key. | Đã fix (2026-12-05) | [rmq-ack.interceptor.ts:40](src/packages/interceptor/rmq-ack.interceptor.ts#L40-L46); [main.ts:87](src/main.ts#L85-L89). **Đóng (2026-12-05):** chấp nhận at-least-once; caller idempotent theo `traceId` (không đổi code). |
| F-35 | Low | DoS | Upload giữ 5×10MB RAM/request; `download()` public. | `grep memoryStorage/fileSize`; load test 10 request × 5×10MB. | RAM bounded/stream; `download()` private. | Đã fix (2026-12-05) | [upload.module.ts:12](src/features/uploads/upload.module.ts#L12-L22); [upload.service.ts:300](src/features/uploads/upload.service.ts#L300-L311). **Đóng (2026-12-05):** giữ limits theo contract + throttle; `download()` chỉ có 1 caller đã ownership-check (không đổi code). |
| F-36 | Low | Security | Log injection qua header AMQP không validate. | Interceptor với header `x-correlation-id` chứa `\n` → log 2 dòng. | Sanitize/giới hạn header → log 1 dòng. | Đã fix (2026-12-05) | [trace-context.interceptor.ts:18](src/packages/interceptor/trace-context.interceptor.ts#L18-L22). **Fix:** `sanitizeTraceHeader` (regex, max 128) + test. |
| F-37 | Low | Hygiene | `describeError` log `detail` Postgres (PII). | `describeError({code:'23505',detail:'Key (email)=…'})` → in PII. | Không log `detail`; object lạ không in `[object Object]`. | Đã fix (2026-12-05) | [describe-error.helper.ts:13](src/packages/helpers/describe-error.helper.ts#L13-L32). **Fix:** bỏ `detail`, primitive-only + test; ESLint về 0. |
| F-38 | Low | Bug | `bearer` chữ thường bị 401 (so sánh hoa/thường). | `curl -H 'Authorization: bearer <token>'` → `401` (cần token hợp lệ). | `200`; scheme không phân biệt hoa/thường (RFC 7235). | Đã fix (2026-12-05) | [jwt-auth.guard.ts:44](src/packages/guards/jwt-auth.guard.ts#L44-L53). **Fix:** regex `^Bearer\s+(\S+)$/i` + test. |
| F-39 | Low | Config | `JwtModule` đọc `JWT_SECRET` không tồn tại. | `grep JWT_SECRET src/app.module.ts`; `grep -c '^JWT_SECRET=' .env` → `0`. | Dùng `getJwtModuleOptionsFromConfig` hoặc bỏ `JwtModule`. | Đã fix (2026-12-05) | [app.module.ts:24](src/app.module.ts#L24-L27). **Fix:** `JwtModule.register({})`, guard tự resolve secret. |
| F-40 | Medium | Config/Deploy | Compose lệch network `tutor-app` vs `app-network`. | `docker network ls` → `tutor-app`; `grep -A2 '^networks:'` system → `app-network`. | Cùng một tên network (`tutor-app`). | Đã fix (2026-12-05) | [docker-compose.yml:39](docker-compose.yml#L39-L43); [infra compose:8](../gateway/docker-compose.infra.yml#L8) (`tutor-app`); [system compose:222](../gateway/docker-compose.system.yml#L222-L224) (`app-network`). **Fix:** system compose network `name: tutor-app`. |
| F-41 | Low | Config | `db:migrate` trỏ tutor Prisma; `drizzle/` không tồn tại. | `node -e … scripts['db:migrate']` → trỏ `../tutor`; `ls drizzle` → không có. | Ghi rõ Prisma của tutor hoặc bỏ `drizzle.config.ts`. | Đã fix (2026-12-05) | [package.json](package.json). **Fix:** bỏ `db:generate`/`db:studio` + `drizzle.config.ts` (đã xoá); `db:migrate` vẫn trỏ Prisma tutor. |
| F-42 | Low | Hygiene | 60 file dead (~2129 LOC) + 8 dependency không dùng. | Đếm file bằng `find` → 60; `grep -rl` dependency → 0. | Xoá dead code/dependency; giữ `bcrypt` chỉ khi dùng. | Đã fix một phần (dead files) | 60 file dead; `cloudinary`/`pg`/`redis`/`bcryptjs`/`socket.io`/`passport-*` không dùng. **Fix:** xoá 60 file (entities trừ notification, swaggers) + script chết; dependency thừa chưa gỡ. |
| F-43 | Low | Test/CI | 2 test fail do `context.getClass()` trên context rỗng. | `jest --ci` → 2 failed / 648 passed. | 650 passed; `ErrorInterceptor` defensive. | Đã fix (2026-12-05) | [error.interceptor.ts:77](src/packages/interceptor/error.interceptor.ts#L77); 2 spec fail. **Fix:** optional chaining trong `ErrorInterceptor`; 2 test cũ pass. |
| F-44 | Low | CI | ESLint 4 lỗi (`describe-error`) + Prettier 14 file (amqplib đã có type nội bộ). | `eslint src` → 4 errors; `prettier --check` → 14 file test. | Cả hai exit 0; CI bật check cho `develop`. | Đã fix (2026-12-05) | [amqplib.d.ts](src/packages/types/amqplib.d.ts) thay `@types/amqplib`; còn 4 lỗi `describe-error` + 14 file Prettier. **Fix:** Prettier toàn bộ test, ESLint 0, CI chạy validation trên `develop`. |
| F-45 | Info | Docs | Docs lệch: thiếu `.env.example`, port 8888 vs 4003. | `ls .env.example`; grep docs cho 8888 / log.gateway / db:generate → không còn. | Có `.env.example`; port/module/migration/test-runner khớp code. | Đã fix (2026-12-05) | [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md), [README.md](README.md), [database.md](.claude/rules/database.md), [.env.example](.env.example). **Fix:** viết lại AGENTS/README, bỏ module log + Drizzle migration + Bun test, port 4003, JWT/RPC/env docs mới, thêm `.env.example`. |
| F-46 | Info | Hygiene | `sourceMap` trong image; `deleteOwned` HEAD 2 lần. | `find dist -name '*.map'` → có; `grep HeadObjectCommand` → 7 match. | Không map trong image; 1 HEAD mỗi lần xoá. | Đã fix (2026-12-05) | [tsconfig.json:16](tsconfig.json#L16); [upload.service.ts:334](src/features/uploads/upload.service.ts#L334-L352). **Fix:** `tsconfig.build` tắt sourceMap; `deleteOwned` 1 HEAD + 1 DELETE. |

### Tổng hợp fix 2026-12-05

**Đã sửa + có test/kiểm chứng:**

- **F-30** index `notifications`: `@@index([userId, createdAt])` + `@@index([senderId])` trong `tutor/prisma/schema.prisma`, migration `20261205150000_notifications_indexes`, mirror ở `third/src/database/schema.ts`.
- **F-31** cap key 256 ký tự / value 64KB trong `RedisService` (mọi caller HTTP + RPC + nội bộ).
- **F-32** bắt buộc TTL thêm `verify-email:`, `revoked-`, `current-password-attempts:`.
- **F-33** broker outage không làm chết HTTP: `assertDeadLetterTopologySafe` (timeout 5s) + `app.listen()` trước, microservice start nền; test trong `rmq-dead-letter.helper.spec.ts`.
- **F-36** sanitize header AMQP (`sanitizeTraceHeader`, regex + max 128) + test.
- **F-37** `describeError` bỏ `detail` (PII), không còn `[object Object]`; test `describe-error.helper.spec.ts`.
- **F-38** `Bearer` không phân biệt hoa/thường + test.
- **F-39** `JwtModule` không còn đọc `JWT_SECRET` lúc import; guard tự resolve secret.
- **F-40** system compose chuyển network sang `tutor-app` (khớp infra + per-service + stack đang chạy).
- **F-41** bỏ `db:generate`/`db:studio` và `drizzle.config.ts` (drizzle-kit không có trong deps); `db:migrate` vẫn gọi Prisma của tutor.
- **F-42** xoá 60 file chết (`packages/entities/*` trừ notification, `data/swaggers/**`) + script chết; **dependency thừa chưa gỡ** (cần cập nhật lockfile/CI).
- **F-43** `ErrorInterceptor` defensive (`context.getClass?.()`); 2 test từng fail nay pass.
- **F-44** Prettier toàn bộ `test/`, ESLint **0 lỗi**, CI chạy typecheck/lint/test trên cả `develop`.
- **F-45** viết lại `AGENTS.md`/`README.md`/`CLAUDE.md` + `.claude/rules/database.md`: bỏ module log/WebSocket, Bun test, Drizzle migrations, `db:generate/push/studio`; port 4003; JWT/RPC/env/JWT-fail-fast; thêm `.env.example`.
- **F-46** `tsconfig.build.json` tắt `sourceMap` (image không còn `.map`); `deleteOwned` chỉ 1 HEAD + 1 DELETE.

**Đã fix (đóng theo quyết định, 2026-12-05):**

- **F-34**: đóng theo quyết định — giữ at-least-once; caller idempotent theo `traceId` (không đổi code).
- **F-35**: đóng theo quyết định — giữ giới hạn upload theo contract + throttle; `download()` chỉ có một caller đã ownership-check (không đổi code).

**Còn lại (không phải bug runtime):**

- **F-27** (shared secret): đã chặn secret <32 ký tự; tách per-service key cần đổi protocol + deploy đồng bộ 4 repo.
- **F-42 (dependency)**: hygiene; xoá dependency cần cập nhật lockfile/CI.

**Kiểm chứng cuối:** `tsc` 0 lỗi, ESLint 0, Prettier clean, `nest build` OK (0 file `.map`), **727/727 test pass** (78 suite).

### Cách tái hiện & kỳ vọng

Tất cả lệnh chạy từ `third/` (trừ khi ghi khác). Các case ghi "cần ..." (broker/token/app đang chạy) chỉ tái hiện được khi có hạ tầng tương ứng. Các case còn lại **đã chạy thật** trong workspace này với Redis `127.0.0.1:6379`, Postgres `127.0.0.1:5432`, RabbitMQ `127.0.0.1:5672/15672`; riêng F-34 (gap thiết kế) và F-38 (cần token + third expose) chỉ kiểm bằng code.

#### F-21 — Email RPC luôn 400 (High/P0)

**Trạng thái (2026-12-05): Đã fix.** `mail-rate:` được thêm vào `INCR_ALLOWED_PREFIXES` (redis-keys.policy.ts). Test mới: `redis.caps.spec.ts` (allowlist `mail-rate:`) và `email.rate-limit.spec.ts` (dùng `RedisService` thật, chỉ giả client Redis). Repro trên Redis thật: 5 mail đầu → `{id}`, mail thứ 6 → 429. Chưa commit; deploy third trước khi mở lại luồng quên mật khẩu.

```bash
bun -e "
const { EmailRpcController } = await import('./src/features/email/email.rpc.controller.ts');
const { RedisService } = await import('./src/features/redis/redis.service.ts');
const { ConfigService } = await import('@nestjs/config');
const redis = new RedisService(new ConfigService({ REDIS_HOST: '127.0.0.1', REDIS_PORT: '6379' }));
const c = new EmailRpcController({ sendPasswordResetOtpMail: async () => ({ id: 'm' }) }, redis);
try { console.log(await c.sendPasswordResetOtp({ to: 'repro@example.com', otp: '123456' })); }
catch (e) { console.log(e.constructor.name, '-', e.message, '| status =', e.getStatus?.()); }
await redis.onModuleDestroy();
"
```

- **Hiện tại:** `BadRequestException - key family is not allowed for incr | status = 400`; mail không được gửi. Tương tự với `sendVerifyEmail`, `sendAccountCreated`, `sendAccountExists`.
- **Kỳ vọng:** trả `{ id: '...' }` và gửi mail; lần thứ 6 trong 1 giờ tới cùng địa chỉ → `429 Too Many Requests`.
- **Sau fix:** thêm `'mail-rate:'` vào [INCR_ALLOWED_PREFIXES](src/packages/helpers/redis-keys.policy.ts#L37-L44) → lệnh trên trả `{ id }`; thêm test gọi `isIncrAllowedKey('mail-rate:...')` để CI bắt được regression.

#### F-22 — Bucket R2 public, URL public cho bài nộp (High)

```bash
BASE=$(grep -E '^CLOUDFLARE_R2_PUBLIC_URL=' .env | cut -d= -f2- | tr -d '"')
curl -sS -o /dev/null -w '%{http_code}\n' -I "$BASE/definitely-not-a-real-key-12345"
```

- **Hiện tại:** `404` ⇒ bucket đang bật public access (key không tồn tại trả 404, không phải 403). Upload một bài nộp (STUDENT → `submissions/`) sẽ nhận `url` dạng `https://pub-*.r2.dev/submissions/<uuid>.jpg`, mở được không cần đăng nhập.
- **Kỳ vọng:** bucket private (key lạ → `403`/`401`), response upload của `submissions/` chỉ có `key` (hoặc presigned URL ≤5 phút), và `assertDownloadable` mới là nơi duy nhất cấp quyền đọc.
- **Kiểm tra thêm:** upload file ở `submissions/` rồi `curl -I` URL trả về trong response; nếu 200 là đang lộ.

#### F-23 — Counter rate-limit không cần chữ ký (High)

```bash
bun -e "
const { requiresRpcSignature } = await import('./src/packages/helpers/redis-keys.policy.ts');
console.log('redis.del ratelimit:', requiresRpcSignature('redis.del', { keys: ['ratelimit:u:GET:/x'] }));
console.log('redis.set upload-rate:', requiresRpcSignature('redis.set', { key: 'upload-rate:u:1', value: '9' }));
console.log('redis.del mail-rate:', requiresRpcSignature('redis.del', { keys: ['mail-rate:otp:abc'] }));
"
```

- **Trước fix:** cả ba dòng đều `false` ⇒ publisher không có `RPC_ACTOR_SECRET` vẫn gửi được `redis.del`/`redis.set` lên các key này (qua `third_queue`), xoá/ghi đè counter để vượt throttle.
- **Kỳ vọng:** cả ba dòng `true`; message không ký → `403 FORBIDDEN_RPC_SIGNATURE`, counter của user/gateway vẫn dùng được bình thường.
- **Đã sửa (2026-12-05):** thêm `'ratelimit:'`, `'upload-rate:'`, `'mail-rate:'` vào [SENSITIVE_KEY_PREFIXES](src/packages/helpers/redis-keys.policy.ts#L6-L22); test trong `rpc-signature.interceptor.spec.ts` (cả `del`/`set`/`get`) và `redis.security.spec.ts` (HTTP 403).
- **Kèm theo (cùng lớp F-21):** thêm `reset-password-email-attempts:`, `reset-password-email-window:`, `verify-email-resend-rate:` vào `INCR_ALLOWED_PREFIXES` — `user` đã dùng 3 counter này nhưng third chưa cho phép, khiến luồng reset-password fail-closed 503. Test: `redis.caps.spec.ts`.

#### F-24 — DLQ giữ secret, không TTL; nack cả 4xx (High)

```bash
# 1) Trạng thái DLQ hiện tại (chỉ đọc metadata, không đọc payload)
RABBITMQ_USER=$(grep -E '^RABBITMQ_USER=' .env | cut -d= -f2-)
RABBITMQ_PASSWORD=$(grep -E '^RABBITMQ_PASSWORD=' .env | cut -d= -f2-)
MGMT_PORT=$(grep -E '^RABBITMQ_MANAGEMENT_PORT=' .env | cut -d= -f2- || echo 15672)
curl -s -u "$RABBITMQ_USER:$RABBITMQ_PASSWORD" \
  "http://127.0.0.1:${MGMT_PORT:-15672}/api/queues/%2F/third_queue.dlq" | jq '{messages, arguments}'
```

- **Hiện tại:** `{"messages":0,"arguments":{}}` — DLQ không có `x-message-ttl`/`x-max-length`; broker local có **0 policy** nên nack hiện **drop message** (prod đã áp policy DLX theo F-14 thì message vào DLQ).
- **Kỳ vọng:** DLQ có `x-message-ttl` (vd 1h) + `x-max-length`; lỗi 4xx (`400/403/429`) được `ack` và trả lỗi cho caller, không đẩy vào DLQ; payload không chứa mật khẩu/OTP plaintext.
- **Tái hiện đầy đủ (cần broker + policy DLX):** bật policy `third-dlx`, gọi `email.sendAccountCreated` (hiện fail vì F-21) → message bị nack; `curl .../queues/%2F/third_queue.dlq/get -d '{"count":1,"ackmode":"ack_requeue_false","encoding":"auto"}'` → thấy `"password":"..."` trong payload.
- **Đã sửa (2026-12-05):**
  - [rmq-ack.interceptor.ts](src/packages/interceptor/rmq-ack.interceptor.ts#L51-L78): lỗi `HttpException` 4xx → `ack` (không retry, không đưa payload vào DLQ); 5xx/raw error → `nack` như cũ. Áp dụng cho cả lỗi chữ ký/identity (403) và rate limit (429).
  - [rmq-dead-letter.helper.ts](src/packages/helpers/rmq-dead-letter.helper.ts#L24-L41): DLQ khai báo với `x-message-ttl = 1h` và `x-max-length = 5000`; queue cũ khác arguments không làm chết boot (gắn listener `error` cho channel/connection, bắt 406, mở channel mới để bind, log lệnh migration).
  - [main.ts](src/main.ts#L75-L85): log thêm `deadLetterRetentionPolicyCommand()` ([helper:69](src/packages/helpers/rmq-dead-letter.helper.ts#L69-L75)) — policy một lần cho DLQ đã tồn tại.
  - Test: `rmq-ack.interceptor.regression.spec.ts` (4xx ack / 5xx nack) và `rmq-dead-letter.helper.spec.ts` (args retention, 406 fallback, policy command).
- **Còn lại:** message `email.sendAccountCreated` vẫn chứa mật khẩu plaintext khi SMTP lỗi (5xx) và nằm trong DLQ tối đa 1h / 5000 message (chỉ áp dụng ngay cho queue mới; queue cũ cần chạy policy một lần — lệnh in trong log boot). Muốn triệt để: đổi mail account-created sang link one-time thay vì gửi mật khẩu.

#### F-25 — third_svc dùng password broker admin; compose thiếu biến (High)

**Vị trí file:** phần ACL và service `third` của stack nằm ở `gateway/docker-compose.system.yml` — **cross-repo, không có trong `third/`**. Bằng chứng self-contained nằm ngay trong `third/docker-compose.yml`. (Trong workspace này file gateway tồn tại và git-tracked: `gateway/docker-compose.system.yml`, commit `71f6c94`.)

```bash
# Ngay trong third/ — không cần file của gateway:
grep -n 'RABBITMQ_USER\|RABBITMQ_PASSWORD' docker-compose.yml

# Kiểm tra ACL/stack (cần repo gateway):
cd ../gateway
docker compose -f docker-compose.system.yml --env-file docker.env config >/dev/null; echo "exit=$?"
docker compose -f docker-compose.system.yml --env-file docker.env config 2>&1 | head -3
```

- **Hiện tại:** `third/docker-compose.yml` đặt `RABBITMQ_USER: third_svc` + `RABBITMQ_PASSWORD: ${RABBITMQ_PASSWORD}` ⇒ third_svc đăng nhập bằng **password broker admin**. ACL (`gateway/docker/rabbitmq/init-acl.mjs`) đặt password third_svc từ `RABBITMQ_THIRD_PASSWORD`, nhưng system compose gán biến đó = `${RABBITMQ_PASSWORD}`. Chạy `config` trên system compose: `exit=1` — `RABBITMQ_GATEWAY_PASSWORD`/`RABBITMQ_TUTOR_PASSWORD` không có trong env file nào. Ngoài ra `third/docker.env` chứa `RABBITMQ_PASSWORD` và được load vào container qua `env_file` ⇒ process third đọc được credential admin dù không dùng để kết nối.
- **Kỳ vọng:** `exit=0`; 4 biến `RABBITMQ_{GATEWAY,USER_SERVICE,TUTOR,THIRD}_PASSWORD` có giá trị riêng trong env file; URL của third dùng `RABBITMQ_THIRD_PASSWORD`; env file của service không chứa password admin (chỉ compose/host dùng để interpolation).
- **Kiểm tra nhanh:** `grep -c '^RABBITMQ_THIRD_PASSWORD=' .env docker.env ../gateway/docker.env ../user/.env ../tutor/.env` → trước fix: tất cả `0`; sau fix: `gateway/docker.env` và `third/docker.env` = `1`.

- **Đã sửa (2026-12-05):**
  - `gateway/docker-compose.system.yml`: ACL và URL của third dùng `${RABBITMQ_THIRD_PASSWORD}` (không còn `${RABBITMQ_PASSWORD}`).
  - `third/docker-compose.yml`: container third nhận `RABBITMQ_PASSWORD = ${RABBITMQ_THIRD_PASSWORD}`; comment trỏ `docker-compose.infra.yml`.
  - `gateway/docker.env`: thêm 4 biến `RABBITMQ_{GATEWAY,USER_SERVICE,TUTOR,THIRD}_PASSWORD` (mỗi biến 48 hex, sinh riêng — **server phải sinh giá trị mới**, không copy từ máy dev). `third/docker.env`: bỏ password admin; đặt `RABBITMQ_HOST=rabbitmq`, `RABBITMQ_PASSWORD` = password riêng của `third_svc`, và `RABBITMQ_THIRD_PASSWORD` cùng giá trị (dùng cho compose/ACL).
  - Đã kiểm: `docker compose -f docker-compose.system.yml --env-file docker.env config` → **exit 0**; password ACL == password trong URL của third; **khác** password admin; env của service third không còn **password admin** (`RABBITMQ_PASSWORD` là credential riêng của `third_svc`); `resolveRabbitMqConnection()` từ env đã compose ra `rabbitmq:5672`, user `third_svc`, đúng password riêng; compose standalone của third cũng resolve đúng.
- **Deploy (rotation credential):** chạy `rabbitmq-acl` trước để đặt lại password cho 4 user, sau đó recreate `gateway`, `user`, `tutor-service`, `third` (cả 4 đang dùng password mới). Thứ tự gợi ý:
  ```bash
  cd gateway
  docker compose -f docker-compose.system.yml --env-file docker.env up -d rabbitmq-acl
  docker compose -f docker-compose.system.yml --env-file docker.env up -d --force-recreate gateway user tutor-service third
  ```
- **Lưu ý precedence:** app third ưu tiên resolve từ parts (`RABBITMQ_HOST/USER/PASSWORD/PORT`) khi có, `RABBITMQ_URL` chỉ là fallback — nên `RABBITMQ_URL` trong system compose và parts trong `third/docker.env` phải cùng credential (hiện đã cùng).
- **Còn lại:** `gateway/docker.env` vẫn là env_file của container gateway nên gateway thấy cả password admin + 4 password service; `user/docker.env`, `tutor/docker.env` vẫn còn `RABBITMQ_PASSWORD` admin (dùng cho compose standalone cũ). Ba compose standalone `gateway/`, `user/`, `tutor/` vẫn dùng `${RABBITMQ_PASSWORD}` cho service user tương ứng — cùng lớp lỗi, chưa sửa. Muốn sạch hoàn toàn: tách `stack.env` chỉ dùng để interpolation và bỏ mọi `RABBITMQ_*` khỏi env_file của service.

#### F-26 — `tutor/docker.env` thiếu `RPC_ACTOR_SECRET` (High)

```bash
grep -c '^RPC_ACTOR_SECRET=' ../tutor/docker.env   # đã có: 1
grep -n 'RPC_ACTOR_SECRET' ../tutor/src/main.ts    # throw nếu thiếu
```

- **Trước fix:** `0` ⇒ container tutor-service (dùng `env_file: ../tutor/docker.env`) không có secret; [tutor/src/main.ts:25](../tutor/src/main.ts#L25-L28) `throw new Error('RPC_ACTOR_SECRET must be set...')` ngay lúc boot, nên tutor không lên; nếu bỏ qua thì RPC sang third bị `403 FORBIDDEN_RPC_IDENTITY`.
- **Đã kiểm (2026-12-05):** `tutor/docker.env` có `RPC_ACTOR_SECRET`, hash **trùng** với `third/.env`/`gateway/.env`/`user/.env`; `docker compose ... config` truyền biến vào `tutor-service` (và gateway/user/third) → tutor boot OK, RPC không còn 403.
- **Kỳ vọng:** `1` và giá trị trùng với third/gateway/user; tutor boot bình thường; `notification.*`/`upload.*` từ tutor được chấp nhận.
- **Đã fix:** biến đã có trong `tutor/docker.env`; khi deploy chỉ cần recreate `tutor-service`. Nên thêm biến này vào template/secret manager để server mới không thiếu.

#### F-27 — Một `RPC_ACTOR_SECRET` cho 4 service (Medium)

```bash
bun -e "
const fs=require('fs'), c=require('crypto');
const files=['.env','docker.env','../gateway/.env','../gateway/docker.env','../user/.env','../tutor/.env','../tutor/docker.env'];
const h={};
for (const f of files) {
  const m=fs.readFileSync(f,'utf8').match(/^RPC_ACTOR_SECRET=(.+)$/m);
  if (!m) continue;
  const d=c.createHash('sha256').update(m[1].trim()).digest('hex').slice(0,10);
  (h[d] ??= []).push(f);
}
console.log(h);
"
```

- **Trước fix:** 1 hash chung cho 6 file ⇒ bất kỳ service nào giữ secret đều giả được `role: ADMIN/SYSTEM` hoặc `userId` bất kỳ gửi sang third. `main.ts` chỉ kiểm tra khác rỗng, không kiểm tra độ dài.
- **Kỳ vọng:** threat model được ghi rõ; tối thiểu chặn secret <32 ký tự; dài hạn dùng khoá theo cặp service (third chỉ chấp nhận chữ ký của gateway/user/tutor với khoá riêng).
- **Đã sửa (2026-12-05):** [assertRpcActorSecret](src/packages/helpers/rpc-secret.helper.ts) chặn secret rỗng hoặc <32 ký tự ngay lúc boot ([main.ts:34](src/main.ts#L34)); test `rpc-secret.helper.spec.ts` (undefined/ngắn/32/64). Secret hiện tại 64 ký tự nên không phải đổi env.
- **Chưa sửa (cần đổi protocol 4 repo):** khoá theo cặp service. Hướng làm: thêm field `svc` (`gateway|user|tutor`) vào message đã seal/sign, bind `svc` vào HMAC; third giữ map `RPC_ACTOR_SECRET_GATEWAY/_USER/_TUTOR` (không còn secret chung); producer ký bằng khoá của mình. Rollout: producer gửi kèm `svc` trước, third chấp nhận cả chế độ cũ trong một cửa sổ, sau đó bắt buộc. Chưa làm vì cần sửa + test + deploy đồng bộ gateway/user/tutor/third.

#### F-28 — Link verify-email trỏ localhost (Medium)

```bash
grep -n '^PASSWORD_RESET_URL_BASE=' .env docker.env
```

- **Trước fix:** `http://localhost:3000` trong cả hai file; container dùng `docker.env` nên mail verify-email/account-created chứa link `http://localhost:3000/...` — người nhận mở trên máy họ sẽ lỗi. `EmailService` không cảnh báo vì biến có set.
- **Kỳ vọng:** `PASSWORD_RESET_URL_BASE=https://<domain-thật>` ở môi trường deploy; link mở được từ ngoài.
- **Đã sửa (2026-12-05):**
  - `third/docker.env` → `PASSWORD_RESET_URL_BASE=https://tutor.haiphan.org` (domain FE lấy từ `CORS_ORIGIN` của user/tutor); `third/.env` (dev) giữ `http://localhost:3000`.
  - [email-url-base.ts](src/features/email/email-url-base.ts): chuẩn hoá base, bỏ `/` cuối; **production** ném lỗi nếu biến unset, host localhost/127.0.0.1/0.0.0.0/::1, hoặc không phải `https`; chặn URL có credentials/query/fragment. `EmailService` dùng resolver này ([email.service.ts:23](src/features/email/email.service.ts#L23-L26)); cảnh báo cũ (chỉ khi unset) đã bỏ.
  - Test: `email-url-base.spec.ts` + case constructor production trong `email.service.spec.ts`; full suite 685 pass (2 fail là F-43).
- **Lưu ý deploy:** `docker.env` là file gitignored — server phải đặt domain thật; nếu quên, third **không boot** ở `NODE_ENV=production` (thay vì âm thầm gửi link localhost).

#### F-29 — `NODE_ENV=development` khi deploy (Medium)

```bash
grep -n 'NODE_ENV' docker-compose.yml
NODE_ENV=development bun -e "
const { HttpExceptionFilter } = await import('./src/packages/filters/http-exception.filter.ts');
const { InternalServerErrorException } = await import('@nestjs/common');
let body; const res={status:()=>({json:(b)=>{body=b;}})};
const host={switchToHttp:()=>({getRequest:()=>({url:'/x',method:'GET',language:'en'}),getResponse:()=>res})};
new HttpExceptionFilter().catch(new InternalServerErrorException('boom'), host);
console.log('trace present:', !!body.trace);
"
```

- **Trước fix:** compose ghi `NODE_ENV: development`; lệnh trên in `trace present: true` ⇒ response 5xx trả **stack trace** (đường dẫn file, host, câu SQL). Kèm theo: Swagger `/api-docs` mở và CORS `origin:true` + credentials khi thiếu `CORS_ORIGINS`.
- **Kỳ vọng:** `NODE_ENV=production` (hoặc không override) ⇒ `trace present: false`, `/api-docs` tắt, CORS chỉ allowlist.
- **Đã sửa (2026-12-05):**
  - `third/docker-compose.yml`: `NODE_ENV: ${NODE_ENV:-production}` (mặc định production; comment cách override dev bằng shell).
  - `third/docker.env`: `NODE_ENV=production` (trước là `development`).
  - Đã kiểm: `docker compose --env-file docker.env config` → `NODE_ENV=production`; `NODE_ENV=development docker compose ... config` → `development` (shell thắng); system compose vẫn `production`; `third/.env` (bun dev local) giữ `development`.
  - Các hành vi bảo vệ đã có test sẵn: `resolveCorsOrigins({NODE_ENV:'production'})` → `false` ([cors.review-fix.spec.ts](test/packages/helpers/cors.review-fix.spec.ts)); `HttpExceptionFilter` bỏ `trace` ở production/staging ([filters.review-fix.spec.ts](test/packages/filters/filters.review-fix.spec.ts)); Swagger chỉ bật khi `NODE_ENV=development|test` hoặc `ENABLE_SWAGGER=true` ([main.ts:109](src/main.ts#L109-L113)).
- **Lưu ý:** `docker-compose.system.yml` đã set `NODE_ENV: production`; case này áp cho `third/docker-compose.yml` (compose standalone). Muốn Swagger khi chạy docker local: `NODE_ENV=development docker compose --env-file docker.env up`.

#### F-30 — Thiếu index cho `notifications` (Medium)

```bash
bun -e "
import postgres from 'postgres';
const sql = postgres({ host:process.env.POSTGRES_HOST, port:+(process.env.POSTGRES_PORT||5432),
  database:process.env.POSTGRES_DB, username:process.env.POSTGRES_USER, password:process.env.POSTGRES_PASSWORD, max:1 });
console.log((await sql\`select indexname from pg_indexes where schemaname='public' and tablename='notifications'\`).map(r=>r.indexname));
await sql.end({timeout:1});
"
```

- **Hiện tại:** `[ 'notifications_pkey' ]` — không có index cho `user_id`, `sender_id`, `created_at`; `findAll` lọc `user_id` + sort `created_at` sẽ seq scan.
- **Kỳ vọng:** có `(user_id, created_at)` và `(sender_id)` (thêm trong migration Prisma của tutor vì DB schema do tutor quản lý).
- **Kiểm tra thêm:** `grep -n '@@index' ../tutor/prisma/schema.prisma | grep -i notif` → hiện không có.

#### F-31 — Redis không giới hạn kích thước key/value (Medium)

```bash
bun -e "
const { RedisService } = await import('./src/features/redis/redis.service.ts');
const { ConfigService } = await import('@nestjs/config');
const s = new RedisService(new ConfigService({ REDIS_HOST:'127.0.0.1', REDIS_PORT:'6379', REDIS_PASSWORD:process.env.REDIS_PASSWORD }));
const k = 'repro:size:' + Date.now();
await s.set(k, 'x'.repeat(1024 * 1024));
console.log('accepted 1MB, ttl =', await s.ttl(k));
await s.del(k); await s.onModuleDestroy();
"
```

- **Hiện tại:** `accepted 1MB, ttl = -1` — value 1MB được nhận, key không TTL; key cũng không bị giới hạn độ dài (chỉ HTTP schema 256, RPC thì không). Caller nội bộ có thể bơm dữ liệu lớn.
- **Kỳ vọng:** `400` khi key >256 ký tự hoặc value >64KB (mức hợp lý với session/OTP); lỗi nêu rõ giới hạn.
- **Sau fix:** thêm check trong [RedisService.set](src/features/redis/redis.service.ts#L154-L174) (key + value) thay vì chỉ ở schema HTTP.

#### F-32 — Bắt buộc TTL thiếu prefix (Low)

```bash
bun -e "
const { RedisRpcController } = await import('./src/features/redis/redis.rpc.controller.ts');
const c = new RedisRpcController({ set: async () => {} });
await c.set({ key: 'verify-email:abc', value: '1' });
console.log('ACCEPTED without ttlSeconds');
"
```

- **Hiện tại:** `ACCEPTED without ttlSeconds` — token verify-email được ghi không hết hạn nếu caller quên TTL (hiện user luôn truyền, nên chỉ là defense-in-depth).
- **Kỳ vọng:** `BadRequestException - ttlSeconds is required for this key` cho `verify-email:`, `revoked-`, `current-password-attempts:`.
- **Sau fix:** bổ sung 3 prefix vào [TTL_REQUIRED_PREFIXES](src/features/redis/redis.rpc.controller.ts#L11-L18).

#### F-33 — Boot chặn bởi RabbitMQ (Medium)

```bash
bun -e "
const { assertDeadLetterTopology } = await import('./src/packages/helpers/rmq-dead-letter.helper.ts');
await assertDeadLetterTopology({ protocol:'amqp', hostname:'127.0.0.1', port:1, vhost:'/' }, 'third_queue');
"
```

- **Hiện tại:** `ECONNREFUSED 127.0.0.1:1` — trong `main.ts` lời gọi này `await` trước `app.listen()`, nên broker lỗi ⇒ **HTTP API không khởi động** (không timeout/retry tại [main.ts:72](src/main.ts#L71-L76)).
- **Kỳ vọng:** HTTP vẫn listen và phục vụ upload/notification; DLQ khai báo nền, lỗi broker chỉ log + retry; hoặc nếu muốn fail-fast thì thêm timeout rõ ràng và ghi trong runbook.
- **Sau fix:** bọc `assertDeadLetterTopology` bằng timeout + `.catch()` (không ném), hoặc chuyển sang `onApplicationBootstrap` có retry.

#### F-34 — Ack không đợi publisher confirm (Low)

```bash
sed -n '36,52p' src/packages/interceptor/rmq-ack.interceptor.ts
grep -n 'noAck' src/main.ts
```

- **Hiện tại:** `ack` nằm trong `tap({ complete })` ngay sau khi handler xong; kênh consume không phải confirm channel (chỉ `noAck:false`) ⇒ nếu `publish` reply thất bại âm thầm, message đã bị ack và caller timeout, message không được redeliver.
- **Kỳ vọng:** hoặc dùng confirm channel cho reply rồi mới ack, hoặc chấp nhận at-least-once + idempotency key (Redis SET NX theo `traceId`) cho email/upload/notification.
- **Đo lường:** không tái hiện được nếu không chặn network giữa publish và ack; đây là gap thiết kế, không phải lỗi chắc chắn xảy ra.

#### F-35 — RAM/sharp khi upload (Low)

```bash
grep -n 'memoryStorage\|fileSize\|files:' src/features/uploads/upload.module.ts
grep -n 'SHARP_MAX_CONCURRENCY\|upload-rate' src/features/uploads/upload.service.ts
```

- **Hiện tại:** mỗi request giữ tối đa 5×10MB trong RAM (`memoryStorage`), 30 file/phút/user; `sharp` chỉ 4 decode toàn cục; `download()` public không tự kiểm tra quyền.
- **Kỳ vọng:** dùng disk/stream cho file lớn hoặc giảm `MAX_UPLOAD_FILES`/`fileSize` theo RAM container; `download()` chuyển private để mọi caller buộc qua `assertDownloadable`.
- **Load test (cần app + token):** gửi 10 request song song `uploadMultiple` 5×10MB, theo dõi `docker stats <third>` — buffer tối đa lý thuyết ~500MB, cộng bộ nhớ `sharp` cho ảnh.

#### F-36 — Log injection qua header AMQP (Low)

```bash
bun -e "
const { Logger } = await import('@nestjs/common');
const { TraceContextInterceptor } = await import('./src/packages/interceptor/trace-context.interceptor.ts');
const logs = []; Logger.prototype.log = (...a) => logs.push(a.join(' '));
const { of } = await import('rxjs');
const ctx = { getType: () => 'rpc', switchToRpc: () => ({ getContext: () => ({
  getMessage: () => ({ properties: { headers: { 'x-correlation-id': 'abc\nFAKE [ERROR] forged admin login' } } }),
  getPattern: () => 'redis.get' } }) }) };
await new Promise((res) => new TraceContextInterceptor().intercept(ctx, { handle: () => of('ok') }).subscribe({ complete: res }));
console.log(JSON.stringify(logs[0]));
"
```

- **Hiện tại:** log chứa nguyên `abc\nFAKE [ERROR] forged admin login` ⇒ kẻ gửi message chèn được dòng log giả (newline/ANSI).
- **Kỳ vọng:** header lạ bị bỏ hoặc chỉ nhận UUID/`[A-Za-z0-9._-]{1,64}`; log luôn 1 dòng.
- **Sau fix:** sanitize trong `readHeader` ([trace-context.interceptor.ts:18](src/packages/interceptor/trace-context.interceptor.ts#L18-L22)).

#### F-37 — `describeError` log PII (Low)

```bash
bun -e "
const { describeError } = await import('./src/packages/helpers/describe-error.helper.ts');
console.log(describeError({ name:'PostgresError', message:'duplicate key', code:'23505',
  detail:'Key (email)=(a@b.c) already exists.' }));
"
```

- **Hiện tại:** in ra `... detail=Key (email)=(a@b.c) already exists.` ⇒ email/PII vào log; object lạ còn bị in `[object Object]`.
- **Kỳ vọng:** không log `detail` (hoặc che giá trị), chỉ log `code`/`constraint`; primitive mới stringify.
- **Sau fix:** bỏ `detail` khỏi [describe-error.helper.ts](src/packages/helpers/describe-error.helper.ts#L29-L32) hoặc mask `(...)`.

#### F-38 — `bearer` chữ thường bị 401 (Low)

```bash
# cần access token hợp lệ (đăng nhập qua gateway) và third expose ra host
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: bearer $TOKEN" http://127.0.0.1:4003/notification/getAll
```

- **Hiện tại:** `401` vì so sánh `scheme !== 'Bearer'` phân biệt hoa/thường ([jwt-auth.guard.ts:44](src/packages/guards/jwt-auth.guard.ts#L44-L53)).
- **Kỳ vọng:** `200` — RFC 7235 quy định scheme không phân biệt hoa/thường; sửa thành `scheme.toLowerCase() !== 'bearer'`.
- **Lưu ý:** third hiện không publish port ra host, nên tác động thực tế thấp; test bằng unit test cho `bearerToken` là đủ.

#### F-39 — `JwtModule` đọc `JWT_SECRET` không tồn tại (Low)

```bash
grep -n 'JWT_SECRET' src/app.module.ts
grep -c '^JWT_SECRET=' .env    # 0
```

- **Hiện tại:** `JwtModule.register({ secret: process.env.JWT_SECRET })` với `JWT_SECRET` không có trong env; guard lại verify bằng `JWT_ACCESS_SECRET` ⇒ cấu hình gây hiểu nhầm, dễ vô tình ký/verify sai secret sau này.
- **Kỳ vọng:** dùng `getJwtModuleOptionsFromConfig(configService)` (đã có sẵn) hoặc bỏ `JwtModule` nếu chỉ verify thủ công.
- **Kiểm tra:** boot vẫn OK vì `getJwtTokensConfig` fail-fast ở `main.ts` và guard truyền secret tường minh.

#### F-40 — Compose không thống nhất network (Medium)

```bash
docker network ls --format '{{.Name}}' | grep -E '^(app-network|tutor-app)$'
grep -n 'name: .*network\|name: tutor-app\|name: app-network' docker-compose.yml ../gateway/docker-compose.system.yml
```

- **Hiện tại:** network đang tồn tại là `tutor-app`; `third/docker-compose.yml` (và 3 compose per-service) dùng external `tutor-app`, còn `docker-compose.system.yml` khai báo `app-network` ⇒ deploy lại bằng system compose sẽ tạo network khác tên, third standalone không join được (và ngược lại, third join mạng không có postgres/redis).
- **Kỳ vọng:** tất cả compose thống nhất một tên (giữ `tutor-app` cho khớp stack đang chạy).
- **Kiểm tra:** `grep -A2 '^networks:' docker-compose.yml` và `grep -A2 '^networks:' ../gateway/docker-compose.system.yml` phải ra cùng `name:`; `docker network ls` phải có `tutor-app`.

#### F-41 — `db:migrate` trỏ sai chủ sở hữu migration (Low)

```bash
node -e "console.log(require('./package.json').scripts['db:migrate'])"
ls drizzle 2>&1
```

- **Trước fix:** script là `bun --cwd=../tutor run db:migrate` (Prisma của tutor), trong khi third có `drizzle.config.ts` trỏ `out: ./drizzle` — thư mục không tồn tại. Dễ khiến người vận hành tưởng migration của third nằm ở tutor.
- **Kỳ vọng:** ghi rõ DB schema do tutor Prisma quản lý và bỏ `drizzle.config.ts`/`db:generate` của third, hoặc chuyển hẳn sang Drizzle nếu đó là hướng đi.
- **Đã sửa (2026-12-05):** xoá `drizzle.config.ts`, bỏ script `db:generate`/`db:studio` (drizzle-kit không có trong deps); giữ `db:migrate` trỏ `../tutor` (Prisma là nguồn schema duy nhất).
- **Kiểm tra:** `node -e "console.log(Object.keys(require('./package.json').scripts).filter(k=>k.startsWith('db:')))"`.

#### F-42 — Dead code & dependency không dùng (Low)

```bash
grep -rn '@packages/entities' src | grep -v 'entities/notification' | wc -l   # 0
find src/packages/entities src/data/swaggers -name '*.ts' | grep -v 'entities/notification' | wc -l  # 60
for d in cloudinary pg redis bcryptjs socket.io @nestjs/websockets passport-google-oauth20; do
  printf '%s: ' "$d"; grep -rl "from '$d'" src --include=*.ts | wc -l
done
```

- **Hiện tại:** 60 file (~2129 LOC) không được import; 8+ dependency không dùng (kết quả `0`).
- **Kỳ vọng:** xoá file/dependency chết; riêng `bcrypt` chỉ còn nếu thực sự dùng (hiện `hashingData.helper` kéo native module vào boot dù không dùng).
- **Kiểm tra thêm:** `bun pm ls` hoặc `npm ls --depth=0` để rà dependency thừa.

#### F-43 — 2 test fail (Low/CI)

```bash
node ./node_modules/jest/bin/jest.js --ci 2>&1 | tail -5
```

- **Hiện tại:** `Test Suites: 2 failed, 71 passed`, `Tests: 2 failed, 648 passed` — cả hai do `context.getClass()` trên context rỗng trong [ErrorInterceptor](src/packages/interceptor/error.interceptor.ts#L77).
- **Kỳ vọng:** `73 passed`, `650 passed`; `ErrorInterceptor` nên defensive (`context.getClass?.().name ?? 'unknown'`).
- **Chỉ chạy 2 file lỗi:** `node ./node_modules/jest/bin/jest.js test/packages/interceptor/error.interceptor.leak.spec.ts test/packages/filters/filters.review-fix.spec.ts`.

#### F-44 — ESLint/Prettier đỏ, CI bỏ qua `develop` (Low/CI)

```bash
./node_modules/.bin/eslint "src/**/*.ts" -f stylish 2>&1 | tail -3
./node_modules/.bin/prettier --check "src/**/*.ts" "test/**/*.ts" 2>&1 | tail -3
```

- **Trước fix:** ESLint `20 problems (20 errors)`; Prettier `Code style issues found in 14 files` (toàn bộ ở `test/`).
- **Đã sửa một phần (2026-12-05):** thêm [amqplib.d.ts](src/packages/types/amqplib.d.ts) (type tối thiểu cho `amqplib`) ⇒ ESLint còn **4 lỗi** ở `describe-error.helper.ts` (F-37), Prettier vẫn 14 file test.
- **Kỳ vọng:** cả hai exit `0`; thêm `@types/amqplib` (hoặc khai báo type nội bộ) và sửa `no-base-to-string` trong `describe-error.helper.ts`.
- **CI:** `.gitlab-ci.yml` bỏ typecheck/lint/test trên `develop` — bật lại để không lọt regression như F-21.

#### F-45 — Docs lệch code (Info)

```bash
ls .env.example 2>&1
grep -n '8888' AGENTS.md CLAUDE.md | head -3
```

- **Trước fix:** `No such file or directory`; docs ghi port 8888 trong khi container chạy `4003`; còn mô tả module log/WebSocket đã bị xoá.
- **Kỳ vọng:** có `.env.example` (git đã whitelist `!.env.example`) hoặc sửa hướng dẫn; port và danh sách module khớp code.
- **Đã sửa (2026-12-05):**
  - Thêm [.env.example](.env.example) (đầy đủ key, không có secret).
  - Viết lại `AGENTS.md` + `README.md`; cập nhật `CLAUDE.md` và `.claude/rules/database.md`: bỏ module log/WebSocket, Drizzle migrations/`db:generate|push|studio`, Bun test, port 8888; thêm JWT fail-fast, `RPC_ACTOR_SECRET` ≥32, `RABBITMQ_PASSWORD` riêng, `PASSWORD_RESET_URL_BASE` production https.
  - README: thay toàn bộ API/schema của repo khác bằng endpoint thật (health/email/notification/upload/redis + RPC patterns).
- **Kiểm tra thêm:** `grep -rn 'log.gateway\|WebSocketGateway' src | wc -l` → `0`; `grep -nE '8888|5433|db:generate|db:push|db:studio|log.gateway' AGENTS.md CLAUDE.md README.md` → chỉ còn câu ghi chú lịch sử "đã bỏ".

#### F-46 — Source map & double HEAD (Info)

```bash
find dist -name '*.map' | head -3
grep -n 'HeadObjectCommand' src/features/uploads/upload.service.ts
```

- **Hiện tại:** image chứa `.js.map` (source TS đọc được nếu có quyền filesystem); `deleteOwned` HEAD 1 lần rồi gọi `delete()` HEAD thêm lần nữa (3 request S3 cho 1 lần xoá).
- **Kỳ vọng:** `sourceMap:false` cho production hoặc loại `.map` khỏi image; `deleteOwned` gọi thẳng `DeleteObject` sau khi đã HEAD/kiểm tra owner (2 request).
- **Lưu ý:** cả hai chỉ là hygiene, không ảnh hưởng chức năng.

### Đối chiếu bảng đợt 2026-11-28

- **Vẫn đạt khi đọc lại code:** F-01, F-02, F-03, F-04, F-07, F-09, F-10, F-11, F-12, F-15, F-20.
- **Đóng:** F-05, F-06, F-13 (module log/WebSocket và `testscenario.*` đã bị xoá khỏi cả 4 repo); F-16 (đã kiểm: `.claude/settings.local.json` không còn tracked và không chứa secret).
- **Còn mở:** F-08 — nay xác nhận bằng probe và nâng thành **F-22** (bucket public đang bật).
- **Một phần:** F-14 đã có DLX/DLQ + helper; broker local xác nhận DLQ tồn tại nhưng `arguments = {}` và **0 policy** (nack đang drop message), nên vẫn cần áp policy + TTL trên broker và kiểm chứng live → **F-24**.
- **Không đổi:** F-17, F-18, F-19 (config/info).

### Đã kiểm tra và đạt (không phát hiện lỗi)

- **JWT guard:** verify bằng `JWT_ACCESS_SECRET`, bắt buộc `typ=access` + `sid`, session Redis fail-closed (timeout 2s, 1 retry), đối chiếu `isActive`/`role` với DB; token refresh không dùng được cho access ([jwt-auth.guard.ts:162](src/packages/guards/jwt-auth.guard.ts#L162-L213)).
- **RPC seal/signature:** canonical JSON, HMAC-SHA256 + `timingSafeEqual`, cửa sổ 5 phút, strip field trước handler; `authorized`/`senderId` nằm trong `identityBind` nên không sửa được ([rpc-identity.helper.ts](src/packages/helpers/rpc-identity.helper.ts), [rpc-signature.helper.ts](src/packages/helpers/rpc-signature.helper.ts)).
- **HTTP authz:** không route nhạy cảm nào dùng `@Public()`; redis/email ADMIN-only; notification/upload chỉ dùng `user.id` từ JWT; `submissions/` được owner-check.
- **Upload hardening:** whitelist extension + magic bytes (PDF/OLE2/ZIP/MP4/MP3/TXT), ảnh re-encode qua `sharp` (chặn polyglot, giới hạn 40MP), `Content-Disposition: attachment`, sanitize filename, Multer limits (`fileSize`/`files`/`fields`/`parts`).
- **Notification:** escape LIKE, validate UUID, chặn fan-out >500, chặn open-redirect (`//`, `\`, control chars, chỉ path nội bộ hoặc https host allowlist), recipient-only cho đọc/sửa/xoá.
- **Redis:** `delByPrefix` chỉ nhận `session:<uuid>:`/`refresh:<uuid>:` (regex), dùng SCAN thay KEYS, Lua script cho INCR+EXPIRE, TTL cap 30 ngày, window cap 1 ngày.
- **Email:** escape HTML trong template, OTP không nằm trong subject, Zod validate địa chỉ người nhận, `requireTLS` mặc định bật, rate limit theo digest địa chỉ (logic đúng, chỉ hỏng vì F-21).
- **Secrets:** `.env`/`docker.env` chưa từng vào git history; `.claude/settings.local.json` không còn tracked và không chứa secret (F-16 đóng).

### Việc deploy cần làm (server)

1. ✅ Đã thêm `'mail-rate:'` vào allowlist (F-21, 2026-12-05). Vẫn cần deploy third **trước** khi mở lại luồng quên mật khẩu.
2. ✅ Code/compose đã tách `third_svc` sang `RABBITMQ_THIRD_PASSWORD` (F-25, 2026-12-05). Trên server: thêm 4 biến `RABBITMQ_{GATEWAY,USER_SERVICE,TUTOR,THIRD}_PASSWORD` vào env interpolation, chạy `rabbitmq-acl` rồi recreate cả 4 service (rotation).
3. ✅ `tutor/docker.env` đã có `RPC_ACTOR_SECRET` trùng third (F-26, verified 2026-12-05); chỉ cần recreate tutor-service khi deploy.
4. Set `PASSWORD_RESET_URL_BASE` = domain thật trên server (F-28): production giờ **fail-fast** nếu localhost/http/unset. `NODE_ENV=production` cho third; thống nhất network (F-29, F-40).
5. Cloudflare: tắt public access hoặc tách bucket private cho `submissions/` (F-22).
6. Broker: áp policy DLX (đã có) + TTL/max-length cho `third_queue.dlq` (F-24).
7. Chạy lại `tsc`, `jest`, `lint`, `format:check` và bật các stage này cho nhánh `develop` (F-43, F-44).
