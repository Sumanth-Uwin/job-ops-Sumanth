import { asc, eq, gt } from "drizzle-orm";
import { db, schema } from "../db/index";

export type SearchMatchRow = { jobId: string; savedSearchId: string };

// Chunked so a large import stays under SQLite's bound-parameter limit.
const INSERT_CHUNK_SIZE = 500;

/** Writes match rows. Existing (job, search) pairs are left unchanged. */
export async function insertSearchMatches(
  rows: SearchMatchRow[],
): Promise<number> {
  if (rows.length === 0) return 0;
  const matchedAt = new Date().toISOString();
  let inserted = 0;
  for (let start = 0; start < rows.length; start += INSERT_CHUNK_SIZE) {
    const chunk = rows.slice(start, start + INSERT_CHUNK_SIZE);
    const result = db
      .insert(schema.searchMatches)
      .values(chunk.map((row) => ({ ...row, matchedAt })))
      .onConflictDoNothing()
      .run();
    inserted += result.changes;
  }
  return inserted;
}

/** The job fields the saved-search matcher reads, plus the id. */
export type MatchableJobRow = {
  id: string;
  title: string;
  location: string | null;
  jobDescription: string | null;
  jobFunction: string | null;
  isRemote: boolean | null;
};

/**
 * One page of jobs (keyset-paginated by id) with only the matcher fields,
 * so backfills never load every job's full row at once.
 */
export async function listMatchableJobsPage(args: {
  afterId: string | null;
  limit: number;
}): Promise<MatchableJobRow[]> {
  const { jobs } = schema;
  const query = db
    .select({
      id: jobs.id,
      title: jobs.title,
      location: jobs.location,
      jobDescription: jobs.jobDescription,
      jobFunction: jobs.jobFunction,
      isRemote: jobs.isRemote,
    })
    .from(jobs);
  const filtered = args.afterId ? query.where(gt(jobs.id, args.afterId)) : query;
  return filtered.orderBy(asc(jobs.id)).limit(args.limit).all();
}

/**
 * Atomically replace all match rows of one saved search with `jobIds`.
 * Returns the number of rows written.
 */
export async function replaceSearchMatchesForSearch(
  savedSearchId: string,
  jobIds: string[],
): Promise<number> {
  const matchedAt = new Date().toISOString();
  return db.transaction((tx) => {
    tx.delete(schema.searchMatches)
      .where(eq(schema.searchMatches.savedSearchId, savedSearchId))
      .run();
    // FK cascades are off at runtime: never write rows for a search that was
    // deleted while its matches were being computed.
    const exists = tx
      .select({ id: schema.savedSearches.id })
      .from(schema.savedSearches)
      .where(eq(schema.savedSearches.id, savedSearchId))
      .get();
    if (!exists) return 0;
    let inserted = 0;
    for (let start = 0; start < jobIds.length; start += INSERT_CHUNK_SIZE) {
      const chunk = jobIds.slice(start, start + INSERT_CHUNK_SIZE);
      const result = tx
        .insert(schema.searchMatches)
        .values(chunk.map((jobId) => ({ jobId, savedSearchId, matchedAt })))
        .onConflictDoNothing()
        .run();
      inserted += result.changes;
    }
    return inserted;
  });
}

/** Ids of jobs matched by at least one enabled saved search. */
export async function listMatchedJobIds(): Promise<Set<string>> {
  const rows = db
    .selectDistinct({ jobId: schema.searchMatches.jobId })
    .from(schema.searchMatches)
    .innerJoin(
      schema.savedSearches,
      eq(schema.searchMatches.savedSearchId, schema.savedSearches.id),
    )
    .where(eq(schema.savedSearches.enabled, true))
    .all();
  return new Set(rows.map((row) => row.jobId));
}

/** Subquery of job ids matched by one saved search, for use in job filters. */
export function jobIdsMatchingSavedSearch(savedSearchId: string) {
  return db
    .select({ jobId: schema.searchMatches.jobId })
    .from(schema.searchMatches)
    .where(eq(schema.searchMatches.savedSearchId, savedSearchId));
}
