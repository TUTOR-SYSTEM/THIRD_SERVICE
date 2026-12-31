# third-service API

Infra/utility service for the tutoring platform: transactional email (SMTP), in-app notifications
(PostgreSQL), file uploads (Cloudflare R2), and the shared `redis.*` RPC surface. Built with
**NestJS 11**, **Drizzle ORM**, **Redis**, **RabbitMQ**, and **JWT verification**.

## Quick Start

```bash
# 1. Start infrastructure (Postgres :5432, Redis :6380, RabbitMQ :5672)
cd ../gateway && docker compose -f docker-compose.infra.yml --env-file docker.env up -d
cd ../third

# 2. Copy env and edit secrets (.env for local dev, docker.env for compose)
cp .env.example .env
cp .env.example docker.env
# Required: JWT_ACCESS_SECRET, RPC_KEY_THIRD_GATEWAY / RPC_KEY_THIRD_TUTOR / RPC_KEY_THIRD_USER (>=32 chars), SMTP_*, MAIL_FROM, R2_*
bun run env:check          # fails fast on missing/weak variables (default: docker.env)

# 3. Install dependencies
npm install

# 4. Apply database migrations
bun run db:migrate

# 5. Start dev server (--watch, port :4003)
bun run start:dev
```

## Project Structure

```
src/
├── main.ts                          # Bootstrap: CORS, guards, RMQ listener, Swagger, listen
├── app.module.ts                    # Root module (global guards, feature imports)
├── app.controller.ts                # Health check + health.redis RPC
├── database/
│   ├── database.module.ts           # @Global Drizzle provider (DRIZZLE token)
│   └── schema.ts                    # Drizzle mirror of the DB schema (queries only)
├── features/
│   ├── email/                       # Nodemailer SMTP + email.* RPC (HTML templates)
│   ├── notification/                # Full 4-layer feature: controller → service → repository
│   ├── uploads/                     # Cloudflare R2 (S3 API) + Sharp, upload.* RPC
│   └── redis/                       # RedisService + redis.* RPC (signed sensitive keys)
├── packages/
│   ├── entities/notification/       # The only Zod schema/DTO domain left in this repo
│   ├── configs/                     # JWT secrets/TTL resolution
│   ├── context/                     # AsyncLocalStorage request context
│   ├── decorators/                  # @Public, @CurrentUser, @Roles, @ApiResponse
│   ├── filters/                     # HttpExceptionFilter, RpcExceptionFilter
│   ├── guards/                      # JwtAuthGuard, RolesGuard, AdminRoleGuard, Language, TokenBucket
│   ├── helpers/                     # RPC signature/identity, DLQ, Redis policy, CORS, errors
│   ├── interceptor/                 # Response, Error, RMQ ack, RPC identity/signature, trace
│   ├── interfaces/                  # SendMailOptions, ApiResponseInterface
│   ├── pipes/                       # ZodValidationPipe
│   └── types/                       # Local amqplib typings
└── data/
    ├── constants/                   # Error/success codes
    └── i18n/                        # vi/en translations
```

## Available Commands

| Command | Description |
|---|---|
| `npm run start:dev` | Dev server on :4003 with watch |
| `npm run build` | Production build |
| `npm run start:prod` | Run production build |
| `npm run lint` | ESLint with --fix |
| `npm run lint:check` | ESLint check only |
| `npm run format` | Prettier format |
| `npm run format:check` | Prettier check |
| `npm test` | Jest unit tests |
| `npm run test:cov` | Jest with coverage |
| `npm run test:e2e` | Jest e2e tests |
| `bun run db:migrate` | Apply pending migrations (delegates to Prisma in `../tutor`) |
| `bun run compose:up` | Docker Compose up (third service; infra chạy từ gateway/docker-compose.infra.yml) |
| `bun run compose:down` | Docker Compose down |

> **Note**: Tests use **Jest** (`bun run test`) for unit tests and **Jest** for e2e. Bun test is not used.

## API Documentation (Swagger)

Once the server is running, visit:

- **Swagger UI**: [http://localhost:4003/api-docs](http://localhost:4003/api-docs)
- **OpenAPI JSON**: [http://localhost:4003/api-docs-json](http://localhost:4003/api-docs-json)

### Authentication

All endpoints require a **Bearer JWT token** in the `Authorization` header unless marked with `@Public()`.

```http
Authorization: Bearer <access_token>
```

**Public endpoints** (no auth required):
- `GET /` — health check

Everything else requires a valid **access** JWT (this service only verifies; tokens are issued by `user`). `GET /email/test` and all `/redis/*` routes additionally require the `ADMIN` role.

### Standard Response Format

**Success** (`ResponseInterceptor`):
```json
{
  "statusCode": 200,
  "message": "Success",
  "data": { ... },
  "timestamp": "2026-06-25T00:00:00.000Z",
  "method": "GET",
  "path": "/notification/getAll"
}
```

**Error** (`HttpExceptionFilter`):
```json
{
  "success": false,
  "statusCode": 422,
  "message": "Validation failed",
  "errors": [{ "field": "email", "message": "Invalid email", "code": "invalid_string" }],
  "path": "/notification/create",
  "trace": "...",
  "timestamp": "2026-06-25T00:00:00.000Z"
}
```

## API Endpoints

> Third-service exposes only its internal/operational HTTP routes; the platform's public API lives
> in the gateway. `/email/test` and every `/redis/*` route are **ADMIN only**.

### Health
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/` | Public | Health check |

### Email
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/email/test` | ADMIN | Send a test mail to `TEST_EMAIL_RECIPIENT` |

### Notifications (`/notification`)
| Method | Path | Description |
|---|---|---|
| POST | `/notification/create` | Create (ADMIN/SYSTEM/TUTOR/STUDENT rules; senderId taken from JWT) |
| GET | `/notification/getAll` | Current user's notifications (page, limit, search, type, isRead) |
| GET | `/notification/getById/:id` | Recipient-only detail |
| PATCH | `/notification/markAsRead/:id` | Recipient-only |
| PATCH | `/notification/markAllAsRead` | Current user |
| DELETE | `/notification/delete/:id` | Recipient-only |

### Uploads (`/upload`)
| Method | Path | Description |
|---|---|---|
| POST | `/upload/upload` | Single file (JWT; ADMIN/TUTOR/STUDENT; 10MB, per-user quota) |
| POST | `/upload/uploadMultiple` | Up to 5 files |
| GET | `/upload/download?key=` | Owner/ADMIN stream (documents `attachment`, `nosniff`) |
| DELETE | `/upload/delete/:key` | Owner/ADMIN |

### Health
| Method | Path | Description |
|---|---|---|
| GET | `/` | Liveness (public) |
| GET | `/health/ready` | Readiness (public): 200 only when Redis, Postgres and the RabbitMQ listener are ready, else 503 |

### Redis (`/redis`, ADMIN only)
| Method | Path | Description |
|---|---|---|
| GET | `/redis/get` / `/redis/exists` / `/redis/ttl` | Read an `admin:` key |
| POST | `/redis/set` / `/redis/getdel` | Write (TTL required, cap 30 days) |
| DELETE | `/redis/del` | Delete keys (keys outside `admin:` return 403) |

### RPC (RabbitMQ `third_queue`)
`redis.*`, `email.*`, `notification.*`, `upload.*`, `health.redis` — see
`src/features/*/*.rpc.controller.ts`. `email.*` and sensitive `redis.*` require `rpcSig`;
identity-bearing payloads require the gateway/tutor seal.

## Database Schema

Third only queries the `notifications` table (plus `users` / `classes` / `class_students` for FK
checks and ownership/teacher-student lookups):

| Column | Notes |
|---|---|
| `id` | UUID PK (`gen_random_uuid()`) |
| `user_id` | recipient, FK users (cascade) |
| `sender_id` | FK users (set null) |
| `class_id` | FK classes (cascade) |
| `student_id` | FK users (cascade) |
| `type` | `SYSTEM` / `TUITION` / `STUDENT` / `TUTOR` |
| `title`, `content`, `sub_content` | text (title 255) |
| `redirect_url` / `action_label` / `action_type` | link + CTA |
| `is_read`, `read_at`, `metadata` | per-recipient read state / jsonb |
| `created_at`, `updated_at` | timestamps |

Indexes: `notifications_user_id_created_at_idx` and `notifications_sender_id_idx`.
DDL is owned by `tutor/prisma/schema.prisma` + migrations; `src/database/schema.ts` here is a
query mirror (other tables in it are vestigial — do not query them from third).

## Key Architecture Decisions

- **Validation**: Zod v4 schemas in `src/packages/entities/{domain}/` with `ZodValidationPipe`
- **ORM**: Drizzle ORM with `postgres.js` for queries (token `'DRIZZLE'`); **DDL/migrations are Prisma in `../tutor`**.
- **Auth**: Global `JwtAuthGuard` verifies access JWTs and the Redis session (`session:{userId}:{sid}`); `@Public()` bypasses. This repo issues no tokens.
- **RPC security**: `email.*` and sensitive `redis.*` require an HMAC signature; identity (`userId`/`role`) is sealed. One key per service pair (`RPC_KEY_*`, ≥32 chars); each pair's key may only send the patterns/roles in `rpc-caller.policy.ts`.
- **Response**: Global interceptor enforces `{ statusCode, message, data, timestamp, method, path }`.
- **Config**: `@nestjs/config`, fail-fast at boot for missing JWT/RPC secrets and invalid production `PASSWORD_RESET_URL_BASE`.

## Environment Variables

See `.env.example` for all options. Key variables:

| Variable | Description |
|---|---|
| `NODE_ENV` / `PORT` | Standard bootstrap vars (API default `4003`; production disables Swagger/stack traces/dev CORS) |
| `DATABASE_URL` or `POSTGRES_*` | PostgreSQL connection |
| `JWT_ACCESS_SECRET` | **Verification only** (fallback `JWT_SECRET`); missing secret fails boot, no hardcoded fallback |
| `JWT_REFRESH_SECRET` | Must match `user` service |
| `JWT_ACCESS_EXPIRES_SECONDS` / `JWT_REFRESH_EXPIRES_SECONDS` | TTL metadata (third does not sign tokens) |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` / `REDIS_URL` | Redis connection |
| `RABBITMQ_URL` or `RABBITMQ_HOST/PORT/USER/PASSWORD/VHOST/TLS` | Broker; `RABBITMQ_USER=third_svc`, `RABBITMQ_PASSWORD` is this service's own credential (not the broker admin) |
| `RPC_KEY_THIRD_GATEWAY` / `RPC_KEY_THIRD_TUTOR` / `RPC_KEY_THIRD_USER` | Per-pair HMAC keys for RPC seal/signature (≥32 chars, distinct, same value in the peer service) |
| `RPC_ACTOR_SECRET` | Legacy key shared by all services, used only for a pair whose key is unset. Production refuses to boot while any peer still uses it (or two pairs share a value) unless `RPC_ALLOW_LEGACY_KEY=true` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` / `SMTP_REQUIRE_TLS` | SMTP transport (STARTTLS required unless explicitly disabled) |
| `MAIL_FROM` | Sender address |
| `PASSWORD_RESET_URL_BASE` | Base URL for verify/account mail links; production requires public https |
| `CLOUDFLARE_R2_ENDPOINT` / `_ACCESS_KEY_ID` / `_SECRET_ACCESS_KEY` / `_BUCKET` / `_PUBLIC_URL` / `_REGION` | R2 uploads |
| `TRUST_PROXY` | Number of proxy hops in front of third (Express `trust proxy`). Compose defaults to `1`; set it to the real count, or every caller shares one IP rate-limit bucket |
| `CORS_ORIGINS` | Comma-separated allowlist; when unset, production disables CORS |
| `NOTIFICATION_REDIRECT_HOSTS` | Allowed hosts for absolute `https://` notification redirect URLs |

## Infrastructure

```bash
# Infrastructure (Postgres :5432, Redis :6380, RabbitMQ :5672) lives in the gateway repo
cd ../gateway && docker compose -f docker-compose.infra.yml --env-file docker.env up -d
cd ../third

# third-service only (joins external network 'tutor-app')
bun run env:check       # manual preflight; compose:up also runs it automatically
bun run compose:up      # = node scripts/check-env.mjs --env-file docker.env && docker compose --env-file docker.env up -d
bun run compose:down
```

`scripts/check-env.mjs` reads `docker.env` (or pass another file / `--env-file <path>`) and exits
non-zero — before anything is built — when a variable required by `docker-compose.yml` interpolation
or by the app's boot path (`RPC_ACTOR_SECRET`, `SMTP_HOST`, `MAIL_FROM`, JWT secret, Postgres/Redis/
RabbitMQ credentials) is missing, empty, too short, or (in production) a placeholder/localhost value.
Shell variables win over the file, matching `docker compose --env-file` precedence. Secrets are
never printed, only variable names.

| Service | Host Port | Image |
|---------|-----------|-------|
| PostgreSQL | 5432 | postgres:16-alpine |
| Redis | 6380 | redis:7-alpine |

## Migrations

Third-service **does not own migrations**. DDL/schema is managed by the tutor repo's Prisma
(`tutor/prisma/schema.prisma`), which mirrors the Drizzle schema used here for queries.

```bash
bun run db:migrate       # → bun --cwd=../tutor run db:migrate (prisma migrate deploy)
bun run db:migrate:dev   # → prisma migrate dev in ../tutor
```

## Seed Scripts

```bash
SEED_PASSWORD=... bun run db:seed:user          # Create a single test user
bun run db:seed:users-bulk    # Bulk create users
bun run db:seed:categories    # Seed default categories
bun run db:seed:wallet        # Seed test wallets
```
