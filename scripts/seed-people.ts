#!/usr/bin/env bun
/**
 * Seed 15 tài khoản demo: 3 tutor, 4 parent, 8 student (lớp 10-12).
 * Mỗi parent có 2 con; student được chia đều cho 3 tutor mới và tutor sẵn có.
 *
 * Usage: bun run db:seed:people   (cần SEED_PASSWORD)
 * Chạy lại an toàn: email đã tồn tại được giữ nguyên.
 */
import 'dotenv/config';
import './_guard-not-production';
import { requireSeedPassword } from './_seed-password';
import { randomBytes } from 'node:crypto';
import { and, asc, eq, notLike } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../src/database/schema';
import { grades, users } from '../src/database/schema';

// third không cài @types/bun: khai báo đúng phần dùng tới.
declare const Bun: {
  password: { hash(data: string, o: { algorithm: 'bcrypt'; cost: number }): Promise<string> };
};

const DOMAIN = 'example.test';

const TUTORS = [
  { username: 'tutor.toan', lastName: 'Nguyễn', firstName: 'Minh', subjects: 'Toán' },
  { username: 'tutor.ly', lastName: 'Lê', firstName: 'Thu Hà', subjects: 'Vật lý' },
  { username: 'tutor.hoa', lastName: 'Vũ', firstName: 'Quang Huy', subjects: 'Hóa học' },
];

const PARENTS = [
  { username: 'parent.hung', lastName: 'Trần', firstName: 'Văn Hùng', relationship: 'Bố' },
  { username: 'parent.lan', lastName: 'Phạm', firstName: 'Thị Lan', relationship: 'Mẹ' },
  { username: 'parent.duc', lastName: 'Hoàng', firstName: 'Minh Đức', relationship: 'Bố' },
  { username: 'parent.mai', lastName: 'Đỗ', firstName: 'Thị Mai', relationship: 'Mẹ' },
];

// Theo thứ tự, cứ 2 student liền nhau là con của một parent trong PARENTS.
const STUDENTS = [
  { username: 'student.an', lastName: 'Trần', firstName: 'Gia An', level: 10 },
  { username: 'student.binh', lastName: 'Trần', firstName: 'Thanh Bình', level: 12 },
  { username: 'student.chi', lastName: 'Phạm', firstName: 'Khánh Chi', level: 11 },
  { username: 'student.dung', lastName: 'Phạm', firstName: 'Tiến Dũng', level: 10 },
  { username: 'student.giang', lastName: 'Hoàng', firstName: 'Hương Giang', level: 12 },
  { username: 'student.khoa', lastName: 'Hoàng', firstName: 'Đăng Khoa', level: 11 },
  { username: 'student.linh', lastName: 'Đỗ', firstName: 'Ngọc Linh', level: 10 },
  { username: 'student.nam', lastName: 'Đỗ', firstName: 'Hải Nam', level: 12 },
];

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

const email = (username: string) => `${username}@${DOMAIN}`;
const userCode = () => randomBytes(3).toString('hex').toUpperCase();

async function main(): Promise<void> {
  // Cùng thuật toán và cost với hashingData.helper của service user.
  const password = await Bun.password.hash(requireSeedPassword(), {
    algorithm: 'bcrypt',
    cost: 12,
  });
  const client = postgres(resolveDatabaseUrl());
  const db = drizzle(client, { schema });
  let created = 0;

  await db.transaction(async (tx) => {
    async function upsert(
      values: Omit<typeof users.$inferInsert, 'email' | 'password' | 'userCode'>,
    ): Promise<string> {
      const address = email(values.username);
      const [inserted] = await tx
        .insert(users)
        .values({ ...values, email: address, password, userCode: userCode() })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id });
      if (inserted) {
        created += 1;
        console.log(`Created: ${values.role} ${address}`);
        return inserted.id;
      }
      console.log(`Skipped (already exists): ${address}`);
      const [found] = await tx.select({ id: users.id }).from(users).where(eq(users.email, address));
      return found.id;
    }

    const gradeIds = new Map<number, string>();
    for (const level of [10, 11, 12]) {
      await tx
        .insert(grades)
        .values({ name: `Lớp ${level}`, level })
        .onConflictDoNothing();
      const [grade] = await tx
        .select({ id: grades.id })
        .from(grades)
        .where(eq(grades.level, level));
      gradeIds.set(level, grade.id);
    }

    const [currentTutor] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'TUTOR'), notLike(users.email, `%@${DOMAIN}`)))
      .orderBy(asc(users.createdAt))
      .limit(1);

    const tutorIds: string[] = currentTutor ? [currentTutor.id] : [];
    for (const tutor of TUTORS) {
      tutorIds.push(await upsert({ ...tutor, role: 'TUTOR' }));
    }

    const parentIds: string[] = [];
    for (const parent of PARENTS) {
      parentIds.push(await upsert({ ...parent, role: 'PARENT' }));
    }

    for (const [index, { level, ...student }] of STUDENTS.entries()) {
      await upsert({
        ...student,
        role: 'STUDENT',
        school: 'THPT Demo',
        gradesId: [gradeIds.get(level)!],
        parentId: parentIds[Math.floor(index / 2)],
        tutorId: tutorIds[index % tutorIds.length],
      });
    }
  });

  console.log(`Done: created ${created} user(s). Password: value of SEED_PASSWORD`);
  await client.end({ timeout: 5 });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
