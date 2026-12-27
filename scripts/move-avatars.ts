/**
 * Copies existing profile pictures from `uploads/` / `submissions/` to `avatars/` and repoints
 * `users.avatar`, so they keep showing after public access to the bucket is turned off.
 * The old objects are left in place.
 *
 *   bun scripts/move-avatars.ts           # dry run: lists what would change
 *   bun scripts/move-avatars.ts --apply   # copy and update
 */
import 'dotenv/config';
import { CopyObjectCommand, S3Client } from '@aws-sdk/client-s3';
import postgres from 'postgres';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing env ${name}`);
  return value;
}

function databaseUrl(): string {
  const direct = process.env.DATABASE_URL?.trim();
  if (direct) return direct;
  const url = new URL(
    `postgres://${required('POSTGRES_HOST')}:${required('POSTGRES_PORT')}/${required('POSTGRES_DB')}`,
  );
  url.username = required('POSTGRES_USER');
  url.password = required('POSTGRES_PASSWORD');
  return url.toString();
}

async function main() {
  const apply = process.argv.includes('--apply');
  const publicBase = required('CLOUDFLARE_R2_PUBLIC_URL').replace(/\/+$/, '');
  const bucket = process.env.CLOUDFLARE_R2_BUCKET?.trim() || 'tutor';
  const s3 = new S3Client({
    region: process.env.CLOUDFLARE_R2_REGION?.trim() || 'auto',
    endpoint: required('CLOUDFLARE_R2_ENDPOINT'),
    credentials: {
      accessKeyId: required('CLOUDFLARE_R2_ACCESS_KEY_ID'),
      secretAccessKey: required('CLOUDFLARE_R2_SECRET_ACCESS_KEY'),
    },
  });
  const sql = postgres(databaseUrl(), { max: 1 });

  let moved = 0;
  let failed = 0;
  try {
    const rows = await sql<{ id: string; avatar: string }[]>`
      SELECT id, avatar FROM users WHERE avatar LIKE ${`${publicBase}/%`}`;
    for (const { id, avatar } of rows) {
      const key = avatar.slice(publicBase.length + 1);
      // Only images our uploader produced; anything else is left for a manual look.
      const match = /^(?:uploads|submissions)\/([\w-]+\.jpg)$/.exec(key);
      if (!match) continue;
      const target = `avatars/${match[1]}`;
      console.log(`${apply ? 'move' : 'would move'} user ${id}: ${key} -> ${target}`);
      if (!apply) continue;
      try {
        await s3.send(
          new CopyObjectCommand({ Bucket: bucket, CopySource: `${bucket}/${key}`, Key: target }),
        );
        await sql`UPDATE users SET avatar = ${`${publicBase}/${target}`} WHERE id = ${id}`;
        moved++;
      } catch (error) {
        failed++;
        console.error(`user ${id}: ${(error as Error).message}`);
      }
    }
    console.log(apply ? `moved ${moved}, failed ${failed}` : 'dry run, nothing changed');
    if (failed) process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

void main();
