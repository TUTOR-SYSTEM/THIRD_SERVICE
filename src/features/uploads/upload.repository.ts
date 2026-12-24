import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { DRIZZLE } from '../../database/database.module';
import { exercise } from '../../database/schema';

/** Read-only look at tutor-service's `exercises` table, for the submission delete rule. */
@Injectable()
export class UploadRepository {
  constructor(
    @Inject(DRIZZLE)
    private readonly db: ReturnType<typeof drizzle>,
  ) {}

  /** Status of every exercise whose submitted files include `key`. */
  async submissionStatuses(key: string): Promise<string[]> {
    const rows = await this.db
      .select({ status: exercise.status })
      .from(exercise)
      .where(sql`${exercise.exerciseUrls} @> ${JSON.stringify([{ key }])}::jsonb`);
    return rows.map((r) => r.status);
  }
}
