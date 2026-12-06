# AGENTS.md

## Quick start

```bash
# Infra (Postgres/Redis/RabbitMQ) chạy từ repo gateway, network 'tutor-app':
cd ../gateway && docker compose -f docker-compose.infra.yml --env-file docker.env up -d
cd ../third
cp .env.example .env      # điền secret trước khi chạy
bun run db:migrate        # Prisma migrations (schema do ../tutor quản lý)
bun run start:dev         # API :4003 + RMQ listener third_queue
```

**Lần đầu / sau khi drop DB:**

```bash
bun scripts/recreate-db.ts   # drop → push schema → seed 3 tài khoản
```

- **Runtime**: Bun (`bun run <script>`); cài dependency bằng `npm install` (lockfile npm).
- **Không có quy ước branch/PR** — commit trực tiếp.
- **CI**: `.gitlab-ci.yml` chạy install → typecheck → lint → test → build; deploy Railway ở nhánh `develop` (validation chạy cả trên `develop`).

## Commands (non-obvious)

| Command | Note |
|---|---|
| `bun run lint` / `bun run lint:check` | Flat ESLint config (`eslint.config.mjs`), type-checked (`projectService: true`), chậm lần đầu. |
| `bun run format` / `bun run format:check` | Prettier. ESLint đã tắt `prettier/prettier` → chạy format riêng. |
| `bun run test` | **Jest** (78 suite / 727 test hiện tại). Không có Bun test runner. |
| `bun run test:cov` / `test:ci` | Jest coverage (v8) / CI mode. |
| `bun run test:e2e` | Jest + Supertest (`test/jest-e2e.json`). |
| `bun run db:migrate` / `db:migrate:dev` | Uỷ quyền cho Prisma của `../tutor`; third không sở hữu migration. |
| `bun run db:seed:*` | Bun scripts trong `scripts/`. |

## Architecture

- **Single NestJS app** (không phải monorepo). Entry: `src/main.ts`; HTTP + RMQ listener chạy cùng process.
- **Global guards** qua `APP_GUARD` trong `app.module.ts`: `JwtAuthGuard`, `LanguageGuard`, `TokenBucketGuard`. Dùng `@Public()` để bỏ qua JWT.
- **Response shape** do `ResponseInterceptor`: `{ statusCode, message, data, timestamp, method, path }`.
- **Validation**: Zod v4 qua `ZodValidationPipe`; chỉ `notification` có schema/DTO.
- **Database**: Drizzle ORM + `postgres.js` cho query đọc/ghi (chỉ `notifications`, `users`/`classes` cho FK/kiểm tra). **DDL/migration do Prisma của `../tutor` quản lý**; `src/database/schema.ts` ở third là bản mirror để query. Drizzle token: `'DRIZZLE'`.
- **Repository**: chỉ `notification` theo đủ 4 lớp controller → service → repository → module.

## Imports

```ts
import { Public } from '@packages/decorators';        // alias @packages/*
import { DRIZZLE } from '../../database/database.module'; // relative trong feature
```

Chỉ `@packages/*` được alias; không tạo alias mới.

## Ports

| Service | Host port |
|---|---|
| API server | `4003` |
| PostgreSQL | `5432` (infra compose map `127.0.0.1:5432`) |
| Redis | `6380` (map `127.0.0.1:6380:6379`) |

## Testing quirks

- **Một runner duy nhất: Jest** (đã bỏ Bun test). Unit + e2e đều dùng Jest; e2e cần Node (Jest 29 không chạy dưới Bun).
- Test đặt trong `test/`; file `*.spec.ts` cho unit, `*.e2e-spec.ts` cho e2e.
- Không có DB fixture/test container; e2e hiện chỉ test health endpoint.

## ESLint & TypeScript quirks

- Chỉ `strictNullChecks: true`, `noImplicitAny: false` (không full strict).
- `recommendedTypeChecked`, cần toàn bộ file tham chiếu; ignore `dist/`, `coverage/`, `node_modules/`.
- `@typescript-eslint/no-explicit-any: off`; `prettier/prettier: off`.
- `amqplib` không có type chính thức → dùng khai báo nội bộ `src/packages/types/amqplib.d.ts`.

## Env & secrets

- `.env`/`docker.env` đều gitignored; dùng **`.env.example`** làm template.
- JWT: bắt buộc `JWT_ACCESS_SECRET` (fallback `JWT_SECRET`); **không còn hardcoded fallback**. `JWT_REFRESH_SECRET` mặc định = access secret.
- `RPC_ACTOR_SECRET` dùng chung 4 service, **bắt buộc ≥32 ký tự** (third fail-fast lúc boot).
- `RABBITMQ_PASSWORD` là credential **riêng của service** (`third_svc`), không phải password broker admin.
- `PASSWORD_RESET_URL_BASE` phải là **https công khai** khi `NODE_ENV=production` (localhost/http làm app không boot).
- `PASSWORD_RESET_URL_BASE` mặc định `http://localhost:3000` ở dev/test.

## Docker

- `docker-compose.infra.yml` (repo gateway) chạy Postgres/Redis/RabbitMQ trên network **`tutor-app`**.
- `third/docker-compose.yml` chạy riêng third, join external `tutor-app`.
- `docker-compose.system.yml` (gateway) là stack all-in-one, cũng dùng network `tutor-app`.
- Healthcheck có ở Postgres/RabbitMQ; volume `postgres_data`.

## Migrations

Third **không có migration riêng**:

```bash
bun run db:migrate      # → bun --cwd=../tutor run db:migrate (Prisma migrate deploy)
```

Schema nguồn: `tutor/prisma/schema.prisma` (mirror 1:1 với Drizzle schema của gateway/third).
Đã bỏ `drizzle.config.ts`, `db:generate`, `db:push`, `db:studio` (drizzle-kit không còn là dependency).

## Skills (`.opencode/skills/`)

| Skill | When to use |
|---|---|
| `drizzle-orm` | Drizzle queries, schema changes, seeding |
| `jwt-auth` | Auth flows, JWT tokens, guards, forgot/reset password |
| `module-consistency` | Ensure controller, service, repository, module stay in sync |
| `feature-patterns` | Write new feature or modify existing — layer-by-layer conventions |
