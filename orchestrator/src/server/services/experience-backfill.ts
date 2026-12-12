/**
 * Backfill for jobs.experience_priority.
 *
 * Computes the stored experience category for rows that have never been
 * computed (experience_priority IS NULL). Rows that already hold a value,
 * including "unknown", are never touched, so running it again is a no-op.
 */

import type Database from "better-sqlite3";
import { computeStoredExperiencePriority } from "./experience-priority";

export interface ExperienceBackfillResult {
  updated: number;
  counts: Record<string, number>;
}

interface PendingRow {
  id: string;
  title: string | null;
  job_description: string | null;
  job_level: string | null;
}

const DEFAULT_BATCH_SIZE = 500;

export function backfillExperiencePriority(
  sqlite: Database.Database,
  options: { batchSize?: number } = {},
): ExperienceBackfillResult {
  const batchSize = Math.max(1, options.batchSize ?? DEFAULT_BATCH_SIZE);
  const selectPending = sqlite.prepare(
    `SELECT id, title, job_description, job_level FROM jobs
     WHERE experience_priority IS NULL LIMIT ?`,
  );
  const updateRow = sqlite.prepare(
    `UPDATE jobs SET experience_priority = ?
     WHERE id = ? AND experience_priority IS NULL`,
  );
  const writeBatch = sqlite.transaction((rows: PendingRow[]) => {
    const written: string[] = [];
    for (const row of rows) {
      const value = computeStoredExperiencePriority({
        title: row.title,
        jobDescription: row.job_description,
        jobLevel: row.job_level,
      });
      if (updateRow.run(value, row.id).changes > 0) written.push(value);
    }
    return written;
  });

  const result: ExperienceBackfillResult = { updated: 0, counts: {} };
  for (;;) {
    const rows = selectPending.all(batchSize) as PendingRow[];
    if (rows.length === 0) break;
    const written = writeBatch(rows);
    for (const value of written) {
      result.counts[value] = (result.counts[value] ?? 0) + 1;
    }
    result.updated += written.length;
    // Every selected row is now non-NULL, so the loop always progresses.
    if (rows.length < batchSize) break;
  }
  return result;
}
