#!/usr/bin/env bun
/**
 * Seed 9 chương trình học Toán, Vật lý, Hóa học lớp 10-12 (SGK Kết nối tri thức).
 *
 * Usage: bun run db:seed:curriculum
 * Chủ sở hữu: SEED_OWNER_EMAIL, mặc định là tài khoản TUTOR tạo sớm nhất.
 * Chạy lại an toàn: chương trình đã có (cùng `code`) được giữ nguyên.
 */
import 'dotenv/config';
import './_guard-not-production';
import { asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../src/database/schema';
import { chapters, curriculums, grades, lessons, users } from '../src/database/schema';
import { BOOKS } from './data/curriculum-kntt';

const COURSE_TIME = '2026-2027';

function resolveDatabaseUrl(): string {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) return databaseUrl;

  const host = process.env.POSTGRES_HOST?.trim() || 'localhost';
  const port = process.env.POSTGRES_PORT?.trim() || '5433';
  const db = process.env.POSTGRES_DB?.trim() || 'backends_db';
  const user = process.env.POSTGRES_USER?.trim() || 'postgres';
  const password = process.env.POSTGRES_PASSWORD?.trim() || 'postgres';

  const url = new URL(`postgres://${host}:${port}/${db}`);
  url.username = user;
  url.password = password;
  return url.toString();
}

async function main(): Promise<void> {
  const client = postgres(resolveDatabaseUrl());
  const db = drizzle(client, { schema });

  const ownerEmail = process.env.SEED_OWNER_EMAIL?.trim();
  const [owner] = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(ownerEmail ? eq(users.email, ownerEmail) : eq(users.role, 'TUTOR'))
    .orderBy(asc(users.createdAt))
    .limit(1);
  if (!owner || (owner.role !== 'TUTOR' && owner.role !== 'ADMIN')) {
    throw new Error('Không tìm thấy tài khoản TUTOR/ADMIN để làm chủ chương trình');
  }

  await db.transaction(async (tx) => {
    for (const book of BOOKS) {
      const title = `${book.subject} ${book.level}`;
      const [existing] = await tx
        .select({ id: curriculums.id })
        .from(curriculums)
        .where(eq(curriculums.code, book.code))
        .limit(1);
      if (existing) {
        console.log(`Skipped (already exists): ${book.code} ${title}`);
        continue;
      }

      await tx
        .insert(grades)
        .values({ name: `Lớp ${book.level}`, level: book.level })
        .onConflictDoNothing();
      const [grade] = await tx
        .select({ id: grades.id })
        .from(grades)
        .where(eq(grades.level, book.level));

      const [curriculum] = await tx
        .insert(curriculums)
        .values({
          userId: owner.id,
          gradesId: grade.id,
          subject: title,
          code: book.code,
          grade: String(book.level),
          courseTime: COURSE_TIME,
          description: `${title} - bộ sách Kết nối tri thức với cuộc sống`,
        })
        .returning({ id: curriculums.id });

      // Số bài chạy liên tục qua các chương, như trong SGK.
      let lessonNumber = 0;
      for (const [index, chapter] of book.chapters.entries()) {
        const [row] = await tx
          .insert(chapters)
          .values({
            curriculumId: curriculum.id,
            title: `Chương ${index + 1}: ${chapter.title}`,
            order: index + 1,
          })
          .returning({ id: chapters.id });

        await tx.insert(lessons).values(
          chapter.lessons.map((name) => {
            lessonNumber += 1;
            return {
              curriculumId: curriculum.id,
              chapterId: row.id,
              title: `Bài ${lessonNumber}: ${name}`,
              order: lessonNumber,
            };
          }),
        );
      }
      console.log(
        `Created: ${book.code} ${title} (${book.chapters.length} chương, ${lessonNumber} bài)`,
      );
    }
  });

  await client.end({ timeout: 5 });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
