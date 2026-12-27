# Rule: NestJS feature pattern (third-service)

There is **no single canonical reference feature** here — unlike `tutor-service`/`user`, this
repo has no `class`-style domain-CRUD feature. It has three genuinely different shapes; pick
whichever matches what you're building. (If you're about to scaffold a `class`/`schedule`-style
child-of-parent feature, stop — that pattern belongs in `tutor-service`, not here.)

## Shape 1 — full layered feature (`notification` is the only example)

`{name}.controller.ts` → `{name}.service.ts` → `{name}.repository.ts`, plus `{name}.module.ts`.
Use this when the feature owns a Postgres table.

- Controller: `@ApiTags`/`@ApiBearerAuth`, HTTP controllers: `app` is `@Public()`; `email`, `log`, `redis` are `AdminRoleGuard` (ADMIN only); `notification` and `upload` stay JWT-guarded (see
  `conventions.md`). RPC handlers never pass through the HTTP guards. Validates body/query with
  `new ZodValidationPipe<Dto>(schema)`, reads `@CurrentUser() user: JwtGuardUser`.
- Service: validates FK-shaped ids with `checkUuidValid` (see `createNotificationService`
  checking `senderId`/`classId`/`studentId`) and throws `BadRequestException`/`NotFoundException`
  — there is no `row.tutorId !== userId` ownership model. Before inserting, create also checks that `senderId`/`userId`/`studentId` exist in `users` and `classId` in `classes` (400 `USER_NOT_FOUND`/`CLASS_NOT_FOUND`), because `RpcExceptionFilter` does not map FK errors (they become 500 + DLQ); do the same for any new FK written through RPC. Callers other than ADMIN/SYSTEM lose `actionType`/`actionLabel`/`metadata` and any external `redirectUrl` (`withoutActionFields`, S-07). Scoping differs per method:
  `findById` (getById), `markAsRead`, `markAllAsRead` and `delete` are all **recipient-only**
  (`user_id = userId`, even for ADMIN; other users' rows 404; a sender cannot read/delete a row
  addressed to someone else). `findAll` lists rows received plus unaddressed rows the caller sent
  (`visibleTo`; only legacy rows now, since create returns 400 `NOTIFICATION_NO_RECIPIENT` when nobody would receive it). The HTTP
  controller always passes `user.id`, and gateway's `notification.getById|markAsRead|delete` payloads
  carry `userId`. Keep that when adding notification endpoints. Also
  exposes an internal fire-and-forget method (`createInternal`) meant to be called from other
  in-process code without the validation/exception path — currently unused (nothing in this repo
  calls it yet; it's there for a future same-process caller, not a cross-repo one — a cross-repo
  caller would go through the RPC contract in `../.claude/rules/architecture.md` instead).
- Repository: plain `and()`/`eq()`/`ilike()`/`or()` conditions built inline (NOT
  `buildListWhereClause` — that helper isn't used in this repo). List method returns
  `{ data, pagination: { total, page, limit, totalPages } }` — note the key is `data`, not the
  resource name (`notifications`); this differs from `tutor-service`/`user`'s convention of
  naming the list key after the resource. Match this repo's own existing shape (`data`) for any
  new list endpoint here rather than importing the other convention.
- Paginated list: run the `count()` query and the rows query together with `Promise.all`.
  `delete`/state-transition service methods use one repo call and 404 on a `null`/`false`
  result (no pre-`findById`).
- Module: `providers: [FooService, FooRepository]`, `exports: [FooService]`.

## Shape 2 — stateless service, no repository (`email`)

`{name}.controller.ts` → `{name}.service.ts` + `{name}.module.ts`. No repository, no Zod
entities under `src/packages/entities/` — the service wraps an external transport (Nodemailer SMTP) directly
and its methods take plain TS object params, not Zod-validated DTOs. `EmailController` currently
exposes only a test route (ADMIN only via `AdminRoleGuard`); real send methods (`sendPasswordResetOtpMail`) are called
from service code, not routed through HTTP.

## Shape 3 — provider/interface, no repository, no entities (exception: `upload.repository.ts`, a read-only lookup of tutor's `exercises` for the delete rule) (`uploads`)

`{name}.controller.ts` → `{name}.service.ts`, plus a `{name}.provider.ts` (an injectable
`Provider` token like `S3_CLIENT` built with a `useFactory`) and a `{name}.interface.ts` (plain
TS interfaces, not Zod). Use this shape for a feature that's a thin wrapper around one external
SDK client (S3-compatible storage, a payment SDK, etc.) with no request-body validation beyond
what `@nestjs/platform-express`'s `FileInterceptor`/Multer already does.

## Infra module (`redis`)

Same as every other service: `@Global()` module, no repository, exported so any feature can
inject it directly.

- `redis` — one `RedisService` owning the `ioredis` connection lifecycle
  (`OnModuleDestroy`), plus `RedisController` (HTTP, ADMIN only via `AdminRoleGuard`, registered in `RedisModule` so it shows in Swagger; routes mirror the RPC names: `GET /redis/get|exists|ttl`, `POST /redis/set|getdel|incr` (`getdel` replies 404 when the key is missing, RPC and HTTP alike), `DELETE /redis/del|delByPrefix`; every route only allows `admin:` keys (403 otherwise), `set` requires `ttlSeconds`) and
  `RedisRpcController` (`@MessagePattern('redis.get'|'redis.set')` +
  `@EventPattern('redis.del')`) — both call the same unmodified `RedisService`.

There is no message-queue module here: this service only *responds*, via the RMQ microservice
`main.ts` opens on `third_queue`. See `[[rmq-rpc-plumbing]]` memory.

## Hosting an RPC responder (the real, working example)

See `RedisRpcController` (`src/features/redis/redis.rpc.controller.ts`): plain
`@MessagePattern(...)`/`@EventPattern(...)` handlers delegating to `RedisService`.
`RpcExceptionFilter` and `TraceContextInterceptor` are applied globally to the RMQ microservice
in `main.ts` (not per-controller). No registry to update — a new handler is live as soon as it
exists, reachable once the caller's `RmqProducer` routes its prefix to `third_queue`.
- Do not change `third_queue`'s queue arguments. gateway, user and tutor declare it with `{ durable: true }` as clients, so any argument added on third's side makes their connections fail with PRECONDITION_FAILED. The dead-letter route is a broker policy, set once (`src/packages/helpers/rmq-dead-letter.helper.ts` prints the command). third declares the DLX and DLQ itself at boot.
- Anything a caller invokes with `.send()` must be a `@MessagePattern` that returns a
  non-undefined value (a void/`@EventPattern` handler gives an empty reply and the caller's
  `send()` fails). Use `@EventPattern` only for `.emit()` targets.
- `redis.get`/`redis.set`/`redis.del` are **generic KV patterns** other services already reuse
  (e.g. `user`'s reset-password tokens and login sessions — see `[[rmq-rpc-plumbing]]`) — don't
  assume a payload arriving on them is about this repo's own domain.

If a feature here ever needs to **call out** to another service, copy gateway's
`src/features/rabbitmq/` module (`RmqModule`/`RmqProducer`) as `user` did.

Upload limits: Multer (`UploadModule`) caps files at `MAX_UPLOAD_BYTES` (10MB, 5 files) and
`UploadService.upload` re-checks size for the RPC path; a missing file or undecodable image is a 400,
`uploadMultiple` deletes already-uploaded files if one fails, and `UploadController.download` streams
with `stream.pipeline` (never bare `pipe`).

Upload delete: `DELETE /upload/delete/:key` runs `UploadService.deleteOwned` (ADMIN or the uploader via
owner metadata; the gateway `authorized` flag does not grant delete; a STUDENT's submitted file only while its exercise is `GRADING`, else 403 `EXERCISE_NOT_GRADING`). RPC `upload.delete` allows ADMIN and STUDENT. Clients must URL-encode the key
(`uploads%2Fx.jpg`); a raw `/` is a 404. Notifications: `NotificationService` adds `detailUrl` to
responses (`notification.detail-url.ts`): the sender's `redirectUrl` if safe (internal path, or https host in
`NOTIFICATION_REDIRECT_HOSTS`), else a per-type page.

Upload hardening (2026-11-24): documents are checked by magic bytes (`matchesDocumentSignature`:
pdf, PK-zip family, OLE2, mp4 `ftyp`, mp3, txt without NUL) in addition to the extension whitelist; sharp
runs with `limitInputPixels: MAX_IMAGE_PIXELS` (40MP); a missing `originalname` is a 400. The per-user quota
uses `RedisService.incrByWithWindow` (atomic Lua INCRBY+EXPIRE) — don't go back to separate incrby/expire.

Upload gotcha: `UploadService.upload` always re-encodes images to JPEG via Sharp (transparency is flattened onto white; an animated GIF keeps only its first frame), so the stored
key ends in `.jpg` and the returned `mimetype` is `image/jpeg` (not the original); non-images keep
their original extension (`bin` if none).

## General

- **Error messages**: `ERROR_MESSAGES` constants from `src/data/constants/error.constant.ts`
  (see `NotificationService` using `ERROR_MESSAGES.NOTIFICATION_NOT_FOUND` etc.) — never
  hardcode strings in exceptions.
- **Register** every new module in `src/app.module.ts` `imports: [...]`.
- **Route names are plural** where the feature is resource-shaped (`@Controller('notifications')`);
  `upload`/`emails` don't follow a resource-plural convention since they aren't CRUD resources.
