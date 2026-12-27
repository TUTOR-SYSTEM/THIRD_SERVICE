#!/usr/bin/env bun
/**
 * Seed 4 lớp học: học sinh, lịch tuần và buổi học theo chương trình đã seed.
 * Cần chạy trước: db:seed:curriculum, db:seed:people.
 *
 * Usage: bun run db:seed:classes
 * Chạy lại an toàn: lớp đã có (cùng `code`) được giữ nguyên.
 *
 * Quy tắc của hệ thống: một học sinh chỉ học các lớp của cùng một gia sư, nên script
 * cũng đặt `users.tutor_id` của học sinh theo gia sư của lớp.
 */
import 'dotenv/config';
import './_guard-not-production';
import { and, asc, eq, inArray, notLike } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../src/database/schema';
import {
  classStudents,
  classes,
  curriculums,
  lessons,
  schedules,
  sessions,
  users,
} from '../src/database/schema';

const DOMAIN = 'example.test';
const WEEKS_BEFORE = 4;
const WEEKS_AFTER = 8;

type Day = 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY' | 'SATURDAY' | 'SUNDAY';

// Thứ tự trùng với Date#getUTCDay().
const WEEK: Day[] = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

type ClassSeed = {
  code: string;
  name: string;
  subject: string;
  curriculumCode: string;
  /** null = tài khoản tutor sẵn có (không thuộc DOMAIN). */
  tutor: string | null;
  students: string[];
  days: Day[];
  start: string;
  end: string;
  format: 'ONLINE' | 'OFFLINE';
  tuition: string;
};

const CLASSES: ClassSeed[] = [
  {
    code: 'TOAN10-A',
    name: 'Toán 10 - Nhóm A',
    subject: 'Toán',
    curriculumCode: 'MAT-010',
    tutor: null,
    students: ['student.an', 'student.dung', 'student.linh'],
    days: ['TUESDAY', 'THURSDAY'],
    start: '18:00',
    end: '19:30',
    format: 'ONLINE',
    tuition: '1500000',
  },
  {
    code: 'TOAN12-A',
    name: 'Toán 12 - Luyện thi',
    subject: 'Toán',
    curriculumCode: 'MAT-012',
    tutor: 'tutor.toan',
    students: ['student.binh', 'student.nam'],
    days: ['MONDAY', 'WEDNESDAY'],
    start: '19:00',
    end: '20:30',
    format: 'OFFLINE',
    tuition: '2000000',
  },
  {
    code: 'LY11-A',
    name: 'Vật lý 11 - Nhóm A',
    subject: 'Vật lý',
    curriculumCode: 'PHY-011',
    tutor: 'tutor.ly',
    students: ['student.chi', 'student.khoa'],
    days: ['WEDNESDAY', 'FRIDAY'],
    start: '17:30',
    end: '19:00',
    format: 'ONLINE',
    tuition: '1600000',
  },
  {
    code: 'HOA12-1K1',
    name: 'Hóa học 12 - Kèm 1-1',
    subject: 'Hóa học',
    curriculumCode: 'CHE-012',
    tutor: 'tutor.hoa',
    students: ['student.giang'],
    days: ['SATURDAY'],
    start: '09:00',
    end: '11:00',
    format: 'OFFLINE',
    tuition: '2500000',
  },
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

/** Các ngày học trong khoảng quanh hôm nay, tính theo giờ Việt Nam. */
function sessionTimes(seed: ClassSeed): { startAt: Date; endAt: Date }[] {
  const todayVn = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  const times: { startAt: Date; endAt: Date }[] = [];
  for (let offset = -WEEKS_BEFORE * 7; offset <= WEEKS_AFTER * 7; offset += 1) {
    const day = new Date(`${todayVn}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + offset);
    if (!seed.days.includes(WEEK[day.getUTCDay()])) continue;
    const date = day.toISOString().slice(0, 10);
    times.push({
      startAt: new Date(`${date}T${seed.start}:00+07:00`),
      endAt: new Date(`${date}T${seed.end}:00+07:00`),
    });
  }
  return times;
}

async function main(): Promise<void> {
  const client = postgres(resolveDatabaseUrl());
  const db = drizzle(client, { schema });

  await db.transaction(async (tx) => {
    const [ownTutor] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'TUTOR'), notLike(users.email, `%@${DOMAIN}`)))
      .orderBy(asc(users.createdAt))
      .limit(1);
    // Học sinh sẵn có cũng vào lớp đầu tiên, để đăng nhập tài khoản đó là thấy lớp.
    const [ownStudent] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'STUDENT'), notLike(users.email, `%@${DOMAIN}`)))
      .orderBy(asc(users.createdAt))
      .limit(1);

    async function userId(username: string): Promise<string> {
      const [row] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, `${username}@${DOMAIN}`));
      if (!row) throw new Error(`Thiếu ${username}: chạy db:seed:people trước`);
      return row.id;
    }

    for (const [index, seed] of CLASSES.entries()) {
      const [existing] = await tx
        .select({ id: classes.id })
        .from(classes)
        .where(eq(classes.code, seed.code));
      if (existing) {
        console.log(`Skipped (already exists): ${seed.code}`);
        continue;
      }

      const tutorId = seed.tutor ? await userId(seed.tutor) : ownTutor?.id;
      if (!tutorId) throw new Error(`Không tìm thấy tutor cho lớp ${seed.code}`);

      const [curriculum] = await tx
        .select({ id: curriculums.id })
        .from(curriculums)
        .where(eq(curriculums.code, seed.curriculumCode));
      if (!curriculum) {
        throw new Error(`Thiếu ${seed.curriculumCode}: chạy db:seed:curriculum trước`);
      }

      const studentIds: string[] = [];
      for (const username of seed.students) studentIds.push(await userId(username));
      if (index === 0 && ownStudent) studentIds.push(ownStudent.id);

      const times = sessionTimes(seed);
      const location = seed.format === 'OFFLINE' ? 'Phòng học 1' : null;
      const [created] = await tx
        .insert(classes)
        .values({
          name: seed.name,
          code: seed.code,
          subject: seed.subject,
          tuition: seed.tuition,
          status: 'OPEN',
          format: seed.format,
          location,
          startTime: times[0].startAt,
          endTime: times[times.length - 1].endAt,
          maxStudents: seed.students.length === 1 ? 1 : 10,
          curriculumId: curriculum.id,
          tutorId,
        })
        .returning({ id: classes.id });

      await tx
        .insert(classStudents)
        .values(studentIds.map((studentId) => ({ classId: created.id, studentId })));
      await tx.update(users).set({ tutorId }).where(inArray(users.id, studentIds));

      await tx.insert(schedules).values(
        seed.days.map((dayOfWeek) => ({
          classId: created.id,
          dayOfWeek,
          startTime: seed.start,
          endTime: seed.end,
          format: seed.format,
          location,
        })),
      );

      const lessonRows = await tx
        .select({ id: lessons.id, title: lessons.title })
        .from(lessons)
        .where(eq(lessons.curriculumId, curriculum.id))
        .orderBy(asc(lessons.order));
      const now = new Date();
      await tx.insert(sessions).values(
        times.map(({ startAt, endAt }, i) => {
          const done = endAt < now;
          return {
            classId: created.id,
            tutorId,
            lessonId: lessonRows[i]?.id ?? null,
            title: lessonRows[i]?.title ?? `Buổi ${i + 1}`,
            sessionNumber: i + 1,
            startAt,
            endAt,
            location,
            status: done ? ('COMPLETED' as const) : ('SCHEDULED' as const),
            actualStartAt: done ? startAt : null,
            actualEndAt: done ? endAt : null,
          };
        }),
      );

      console.log(
        `Created: ${seed.code} ${seed.name} (${studentIds.length} học sinh, ${times.length} buổi)`,
      );
    }
  });

  await client.end({ timeout: 5 });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
