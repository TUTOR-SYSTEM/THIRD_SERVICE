# Rule: Code conventions

See `../.claude/rules/shared-conventions.md` for the cross-service baseline (imports, Zod
validation, secrets, style, messages, Swagger, logging). This file only covers what's specific
or different in third-service.

- **Auth**: routes are guarded globally by `IpRateLimitGuard`, `JwtAuthGuard`, `LanguageGuard`, and
  `TokenBucketGuard` (all four registered as `APP_GUARD` in `app.module.ts`, in that order).
  HTTP controllers: `app` is class-level `@Public()` (health only). `email`, `log` and `redis` are
  JWT-guarded and ADMIN only via `@UseGuards(AdminRoleGuard)` (from `@packages/guards`); the review
  of 2026-11-23 replaced the earlier no-token exposure. RPC (`*.rpc.controller.ts`) is not HTTP, so
  the global guards never run on it and it is unaffected. Do not add `@Public()` to RPC handlers.
  `notification` and `upload` stay guarded by the global `JwtAuthGuard` (no `@Public()`; `upload` reads `@CurrentUser().role`/`id`, so it must have a token),
  because its handlers scope data by `@CurrentUser().id` and must not run without a user. **No fallback JWT secret**: always read it through
  `resolveJwtAccessSecret(configService)` (`@packages/configs/jwt-sign.config`), which throws when
  `JWT_ACCESS_SECRET`/`JWT_SECRET` is unset — never reintroduce a hard-coded default. There is no `admin`/`student`/`auth` feature in this repo — `@Roles`/
  `RolesGuard` exist in `@packages/guards` (shared package copy) but nothing here currently uses
  them.
- **Helpers actually used here** (`@packages/helpers`): `checkUuidValid` (FK validation in
  `NotificationService`), `validateRequiredEnvs` (`database.module.ts`). `generateCode`,
  `hashData`/`compareData`, `buildListWhereClause`, `signAccessToken`/`signRefreshToken` are
  present in the shared `@packages/helpers` copy but unused in this repo's actual feature code —
  don't reach for `buildListWhereClause` on a new list endpoint here; `notification`'s own
  inline `and()`/`eq()`/`ilike()` style is the local convention (see
  `.claude/rules/nestjs-feature-pattern.md`).
- **List response shape**: `{ data, pagination }` (see `NotificationRepository.findAll`) — the
  list key is `data`, not the resource name. This differs from `tutor-service`/`user`'s
  convention; match this repo's existing shape for consistency within it.
- **Swagger tags in `main.ts` must match `@ApiTags(...)` usage.** The `DocumentBuilder` tag list
  is trimmed to exactly the tags this repo's controllers use: `Email`, `Notifications`, `Upload`, `Logs`,
  `Health`, `Redis`. When you add or rename an `@ApiTags(...)`, add the matching `.addTag(...)`
  in `main.ts`; when you remove one, remove its tag too. The title is `Third Service API`.
  Only non-production builds expose Swagger (`NODE_ENV !== 'production'`).
- **Request logging removed (2026-11-28)**: the request-log pipeline (`log` feature, `request_logs` writes, `log-sink`, `LoggerInterceptor`) was deleted. Do not add request logging back. The `request_logs` table still exists in the schema and is unused.
- **Error logging (2026-11-29)**: log thrown errors through `describeError`/`formatErrorLog`/`traceTag` (`@packages/helpers/describe-error.helper`), never bare `error.message` — it is empty for `AggregateError` (refused DB connection) and drops `code`/`cause`/nested `errors[]`. `ErrorInterceptor`, `RpcExceptionFilter`, `TraceContextInterceptor` and `HttpExceptionFilter` (5xx) log with `correlationId`/`traceId`/`parentTraceId`; DB connect logs `host:port/db` only (no credentials). Client responses stay generic.
- **Redis**: `RedisService` rejects an empty key, a non-string value, and a `ttlSeconds` that isn't a
  positive number (400) — a bad TTL must never create a key that never expires. Commands time out
  after 5s; `TokenBucketGuard` fails open (and keys by route pattern) when Redis is down. `incr`/`incrWithWindow` only count key families listed in `INCR_ALLOWED_PREFIXES` (`src/packages/helpers/redis-keys.policy.ts`): a new counter family (e.g. `mail-rate:`, F-21) must be added there in the same change, or its caller gets 400. Mock-based unit tests of the caller never hit this list, so cover it with a test using the real `RedisService` (see `test/features/email/email.rate-limit.spec.ts`).
- **JwtAuthGuard also checks the DB role** (2026-11-24): after the Redis session check it loads
  `isActive` + `role` and rejects (401) a token whose `role` differs from the user row.
- **RabbitMQ in third `main.ts`** (2026-11-28): uses `resolveRabbitMqConnection()` (object from `RABBITMQ_HOST` (default localhost)/`PORT`/`USER`/`PASSWORD`/`VHOST`/`TLS`, `RABBITMQ_URL` only as fallback) for both the DLQ assert and the RMQ listener. Other repos still use the URL form. Older note: `resolveRabbitMqUrl()` (`@packages/helpers/rmq-url.helper`) uses `RABBITMQ_URL`, else builds one from `RABBITMQ_HOST`/`PORT`/`USER`|`DEFAULT_USER`/`PASSWORD`|`DEFAULT_PASS`/`VHOST`/`TLS`. Same helper (`rabbitmq/rmq-url.ts`) lives in gateway, user, tutor, user-tutor-link; keep the copies identical.
- **Compose preflight**: `bun run compose:up` / `podman:up` run `scripts/check-env.mjs` first. It
  reads `docker.env` (or `--env-file <path>`) and exits non-zero on missing/weak variables before
  anything is built; it never prints values. When an env var becomes boot-required (or is
  interpolated by `docker-compose.yml` via `${VAR:?}`), add it to that script's `REQUIRED` list and
  to `.env.example` in the same change.
- **Swagger is opt-in**: only when `NODE_ENV` is development/test or `ENABLE_SWAGGER=true` (unset
  `NODE_ENV` no longer exposes `/api-docs`). `main.ts` calls `app.enableShutdownHooks()`.
- **No raw error text to HTTP clients**: `ErrorInterceptor` always answers non-HTTP, non-constraint errors with
  "Internal server error" (real message only in logs). Seed scripts import `scripts/_guard-not-production.ts`.
  SMTP uses `requireTLS` when auth is set plus connection/socket timeouts; multer also caps `fields`/`parts`.
- **Don't use `ZodValidationPipe` for plain string params**: it JSON-parses strings; `generateCode` uses `crypto.randomInt`.
- **Size caps on free text**: notification `content` ≤ 5000, `metadata` ≤ 10KB — keep caps when adding fields.
- **Never log connection strings/secrets** (e.g. `DATABASE_URL`), and never use `redis KEYS` —
  use `SCAN` + `MGET` (see `health.redis` in `app.controller.ts`). HTML emails must
  `escapeHtml` user-supplied values.
- **`cloudinary` is an unused dependency** — file uploads go through Cloudflare R2
  (`@aws-sdk/client-s3` against an R2 endpoint), not Cloudinary. Don't add Cloudinary code
  expecting it to be wired up; it isn't.
- **New error codes need a gateway copy**: add the key to `src/data/i18n/error.i18n.ts` and also to `../gateway/src/data/i18n/error.i18n.ts` (gateway localizes codes with its own dictionary, so a missing key reaches clients as the raw code).
- **RPC replay guard is two-state** (`rpc-replay.helper.ts`, `runOnce`): the Redis marker is `p:<attempts>`
  while processing (TTL 24h10m) and `done` after success (TTL 15 min; a failed handler also shortens
  its `p:` marker to 15 min). A broker-`redelivered` message that is not `done` runs
  again (MAC still checked, signature age up to 24h), at most 3 deliveries, then DLQ (503, never 4xx:
  `RmqAckInterceptor` acks and drops 4xx). Delivery is therefore at-least-once: a crash between the
  side effect and `done` repeats it, as does a lost ack redelivered more than 15 min after `done`. DLQ messages that are signed or sealed cannot be replayed.
- **Failed `email.*` messages, and `redis.set` on a sensitive key, are never dead-lettered** (S-03:
  they carry passwords/OTP/tokens/sessions).
  `RmqAckInterceptor` acks and drops them; the caller gets the error reply and must resend.
- **RPC signature is an allow-list** (S-05): every `redis.*` needs `rpcSig` except reads whose keys are
  all in `UNSIGNED_READABLE_PREFIXES`; `email.*` and `upload.owner` always need it.
  `redis-keys.policy.ts` is identical in third/user/tutor/gateway: change all four together.
- **Guard order** (S-06): `IpRateLimitGuard` (per IP, 300/60s, before auth) → `JwtAuthGuard` →
  `LanguageGuard` → `TokenBucketGuard` (per user and route).
- **RabbitMQ per-target exchanges** (TS-01, `rmq-exchange.ts`, identical in all four services): with `RMQ_EXCHANGES=true` (all compose files) requests go to `rpc.<target>` and replies to `rpc.reply.<caller>`; no broker account may write to `amq.default`. A new caller/target pair needs both the `callers` list in the target's `main.ts` and the grants in `docker/rabbitmq/init-acl.mjs` (identical in four repos). Off, e.g. local dev as admin, Nest's default transport is used.
- **RPC keys are limited per peer** (S-04): a valid MAC only proves which pair signed. third allow-lists patterns and roles in `rpc-caller.policy.ts`; user-service limits tutor's key to the two link patterns; tutor accepts only the gateway's key. A new cross-service call must be added there. tutor-service notifies as `SYSTEM`, never `ADMIN`. `RPC_ACTOR_SECRET` is ignored for any pair that has its `RPC_KEY_*`.
- **Redis key allow-lists** (`redis-keys.policy.ts`): ADMIN HTTP routes only `ADMIN_KEY_PREFIXES` (`admin:`, TTL required on set); `incrByWithWindow` only `INCRBY_ALLOWED_PREFIXES` (`upload-rate:`), window at most 1 day.
- **Replay guard `inFlight`** is per process: a redelivery during a run joins it (same result, one ack). Across replicas delivery stays at-least-once.
