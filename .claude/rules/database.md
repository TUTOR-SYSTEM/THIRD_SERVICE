# Rule: Database & migrations

- **Third-service owns no migrations.** DDL is managed by the `tutor` repo's Prisma schema
  (`tutor/prisma/schema.prisma`); third's `src/database/schema.ts` is a hand-synced Drizzle mirror
  for queries. There is no `drizzle/` directory and no `drizzle.config.ts` here.
- To change a table: update `tutor/prisma/schema.prisma`, generate/commit a Prisma migration
  there, and mirror the column/index change in third's `schema.ts`. Run migrations via
  `bun run db:migrate` (delegates to `../tutor`) — never destructive commands automatically.
- All tables use UUID primary keys (`.defaultRandom()`), snake_case column names mapped from
  camelCase TS properties, and `created_at`/`updated_at` timestamps. Declare enums as
  `pgEnum('name', [...])` at the top of `schema.ts`.

## Important: `schema.ts` is much bigger than what this repo actually uses

`src/database/schema.ts` defines the **entire education-domain table set** — `classes`,
`class_students`, `schedules`, `class_sessions`, `curriculums`, `chapters`, `lessons`,
`tuitions`, `student_scores`, `ai_messages`, `attendances`, `exercises`, `conversations`,
`conversation_participants`, `messages` — plus `users` and `grades`. This is the same schema
`tutor-service` owns. But **this repo's only real feature-backed table is `notifications`**
(`src/features/notification/*` is the only feature that owns a table; `uploads` also has a read-only repository, see the B-07 exception below); nothing in
`src/features/` queries `classes`, `sessions`, `curriculums`, etc.

Treat the non-`notifications`/non-`users` tables here as **vestigial** — they exist in this
repo's schema file (and its Postgres database, if migrations were ever run against it) only
because the file was copied wholesale from `tutor-service` at some point, not because
third-service owns or should query that data. Concretely:

- **Don't add a repository method against `classes`/`sessions`/etc. from this repo.** If a
  notification (or any third-service feature) needs class/session data, that's a sign the
  request should go through the RPC contract to `tutor-service` (see
  `../.claude/rules/architecture.md`) once it has responders wired up — not a direct Drizzle
  query into a table this service doesn't semantically own.
- **The `notifications` table itself does reference `classes.id`/`users.id`** (`classId`,
  `studentId`, `userId`, `senderId` FKs) — those FK columns exist and are used by
  `NotificationRepository`. Postgres enforces them for real: `senderId`/`userId`/`studentId` must
  exist in `users` and `classId` in `classes`, or create fails with "Referenced record not found
  (foreign key violation)" (400). Keep the referenced rows present in this database (the sample
  class `MATH10-A` and the existing users were seeded for Swagger; see the memory note).
- If you're asked to trim `schema.ts` down to just `notifications` + `users` (the same cleanup
  `user`'s schema went through — see that repo's `[[trimmed-feature-set]]` memory for the
  pattern), that's a deliberate migration-generating change — confirm with the user first, don't
  do it as a side effect of an unrelated task.
- Enums (`classStatusEnum`, `sessionStatusEnum`, etc.) declared for those vestigial tables are
  likewise unused by any `src/features/` code — don't treat their presence as evidence a
  class/session feature exists here.

This repo has no local migration folder; the full schema is materialised by tutor's Prisma
migrations. That doesn't mean third runs code against all of it.

## Schema import gotcha (2026-09-29, updated 2026-10-10)

**Never import `@tutor/gateway/schema` (or any other `@tutor/*` package) from `src/`.** That path
only resolves in a local dev checkout that has the sibling `gateway` repo linked; the Docker build
(`COPY src ./src` into a builder with no sibling repo) fails with `TS2307: Cannot find module
'@tutor/gateway/schema'`. Every feature imports tables from the local mirror instead, e.g.
`import { notifications } from '../../database/schema'`. Keep the mirror in sync with gateway by
hand (commit "Sync local schema mirror with gateway develop"), not by importing gateway's file.

`src/database/database.module.ts` imports the local mirror with `import * as schema from
'./schema'`. Because of `esModuleInterop`, that namespace gets an extra `default`
key holding a null-prototype ESM namespace, and drizzle's `is()` crashes on it
(`Cannot read properties of null (reading 'constructor')`, logged misleadingly as "PostgreSQL
connect failed"). The module therefore strips the `default` key (`Object.fromEntries(Object.entries(schema)
.filter(([key]) => key !== 'default'))`) and passes `{ schema: tables }` to `drizzle()`. Keep that when touching the provider
(same fix lives in `user` and `tutor-service`). The `request_logs` table still exists in the
mirror but is unused: request logging was removed from third on 2026-11-28 (see
`.claude/rules/conventions.md`). The `test_scenarios`/`test_runs`/`test_fixtures` tables and
their enums were also removed with the test-scenario feature.

## Read-only exception: `exercises` (B-07)

`UploadRepository.submissionStatuses` reads `exercises` (owned by `tutor-service`): a STUDENT may
delete a submitted file only while that exercise is `GRADING`. Read-only, never write it. A change to
`exercise_urls` or `exercise_status` in tutor must be mirrored here.
