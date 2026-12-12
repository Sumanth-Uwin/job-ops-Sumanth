/**
 * Job repository - data access layer for jobs.
 */

import { randomUUID } from "node:crypto";
import {
  type CreateJobInput,
  type DatePostedFilter,
  EXPERIENCE_PRIORITY_UNKNOWN,
  type ExperiencePriority,
  type Job,
  type JobFeedQueryFilters,
  type JobFeedSortDirection,
  type JobFeedSortKey,
  type JobListItem,
  type JobStatus,
  type JobSponsorFilter,
  type JobsRevisionResponse,
  parseJobSalaryBounds,
  type RemoteTypeFilter,
  SPONSOR_CONFIRMED_MIN_SCORE,
  SPONSOR_POTENTIAL_MIN_SCORE,
  type StoredExperiencePriority,
  type UpdateJobInput,
} from "@shared/types";
import {
  type AnyColumn,
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  like,
  lt,
  ne,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import { db, schema } from "../db/index";
import { computeStoredExperiencePriority } from "../services/experience-priority";
import { jobIdsMatchingSavedSearch } from "./search-matches";

const { jobs } = schema;

function normalizeStatusFilter(statuses?: JobStatus[]): string | null {
  if (!statuses || statuses.length === 0) return null;
  return Array.from(new Set(statuses)).sort().join(",");
}

/**
 * Get all jobs, optionally filtered by status.
 */
export async function getAllJobs(statuses?: JobStatus[]): Promise<Job[]> {
  const query =
    statuses && statuses.length > 0
      ? db
          .select()
          .from(jobs)
          .where(inArray(jobs.status, statuses))
          .orderBy(desc(jobs.discoveredAt))
      : db.select().from(jobs).orderBy(desc(jobs.discoveredAt));

  const rows = await query;
  return rows.map(mapRowToJob);
}

/** Columns selected for lightweight JobListItem rows. */
const listItemSelection = {
  id: jobs.id,
  source: jobs.source,
  title: jobs.title,
  employer: jobs.employer,
  jobUrl: jobs.jobUrl,
  applicationLink: jobs.applicationLink,
  datePosted: jobs.datePosted,
  deadline: jobs.deadline,
  salary: jobs.salary,
  location: jobs.location,
  status: jobs.status,
  outcome: jobs.outcome,
  closedAt: jobs.closedAt,
  suitabilityScore: jobs.suitabilityScore,
  sponsorMatchScore: jobs.sponsorMatchScore,
  recommendedResumeId: jobs.recommendedResumeId,
  recommendedResumeName: jobs.recommendedResumeName,
  recommendedResumeScore: jobs.recommendedResumeScore,
  selectedResumeId: jobs.selectedResumeId,
  selectedResumeName: jobs.selectedResumeName,
  selectedResumeScore: jobs.selectedResumeScore,
  jobType: jobs.jobType,
  jobFunction: jobs.jobFunction,
  salaryMinAmount: jobs.salaryMinAmount,
  salaryMaxAmount: jobs.salaryMaxAmount,
  salaryCurrency: jobs.salaryCurrency,
  experiencePriority: jobs.experiencePriority,
  discoveredAt: jobs.discoveredAt,
  appliedAt: jobs.appliedAt,
  updatedAt: jobs.updatedAt,
} as const;

async function selectListItems(
  where: SQL | undefined,
  paging?: { limit: number; offset: number },
  orderBy: SQL[] = [desc(jobs.discoveredAt)],
): Promise<JobListItem[]> {
  const base = db
    .select(listItemSelection)
    .from(jobs)
    .where(where)
    .orderBy(...orderBy);
  const rows = paging
    ? await base.limit(paging.limit).offset(paging.offset)
    : await base;
  return rows.map((row) => ({
    ...row,
    source: row.source as JobListItem["source"],
    status: row.status as JobStatus,
  }));
}

/**
 * Get lightweight list items for jobs, optionally filtered by status.
 */
export async function getJobListItems(
  statuses?: JobStatus[],
): Promise<JobListItem[]> {
  return selectListItems(
    statuses && statuses.length > 0
      ? inArray(jobs.status, statuses)
      : undefined,
  );
}

function datePostedThreshold(filter: DatePostedFilter): string {
  const now = new Date();
  switch (filter) {
    case "24h":
      now.setHours(now.getHours() - 24);
      break;
    case "3d":
      now.setDate(now.getDate() - 3);
      break;
    case "7d":
      now.setDate(now.getDate() - 7);
      break;
    case "30d":
      now.setDate(now.getDate() - 30);
      break;
  }
  return now.toISOString();
}

/**
 * Effective posting day (YYYY-MM-DD) of a job. `date_posted` comes from many
 * extractors in mixed formats; only values that start with an ISO calendar
 * date are trusted. Everything else (NULL, relative "3d ago", epoch strings)
 * falls back to the day the job was discovered, the closest upper bound we
 * have on its posting date.
 */
const effectivePostedDay = sql`(CASE WHEN ${jobs.datePosted} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]*' THEN substr(${jobs.datePosted}, 1, 10) ELSE substr(${jobs.discoveredAt}, 1, 10) END)`;

function datePostedCondition(filter: DatePostedFilter): SQL {
  const thresholdDay = datePostedThreshold(filter).slice(0, 10);
  return sql`${effectivePostedDay} >= ${thresholdDay}`;
}

function sponsorCondition(sponsor: JobSponsorFilter): SQL {
  switch (sponsor) {
    case "confirmed":
      return gte(jobs.sponsorMatchScore, SPONSOR_CONFIRMED_MIN_SCORE);
    case "potential":
      return and(
        gte(jobs.sponsorMatchScore, SPONSOR_POTENTIAL_MIN_SCORE),
        lt(jobs.sponsorMatchScore, SPONSOR_CONFIRMED_MIN_SCORE),
      )!;
    case "not_found":
      return lt(jobs.sponsorMatchScore, SPONSOR_POTENTIAL_MIN_SCORE);
    case "unknown":
      return isNull(jobs.sponsorMatchScore);
  }
}

/** Case-insensitive (ASCII) substring match with LIKE wildcards escaped. */
function containsLiteral(column: AnyColumn, term: string): SQL {
  const escaped = term.replace(/[\\%_]/g, (char) => `\\${char}`);
  return sql`${column} LIKE ${`%${escaped}%`} ESCAPE '\\'`;
}

/*
 * Salary bounds come from a SQLite user function so the server filter and
 * sort use exactly the same parser as the client (structured amounts, else
 * numbers parsed from the free-text salary, which most extractors only
 * provide). Registered lazily, once per connection.
 */
const SALARY_MIN_FN = "jobops_salary_min";
const SALARY_MAX_FN = "jobops_salary_max";
const salaryFnClients = new WeakSet<object>();

type SqliteFunctionHost = {
  function: (
    name: string,
    options: { deterministic: boolean },
    fn: (...args: unknown[]) => unknown,
  ) => unknown;
};

function ensureSalaryFunctions(): void {
  const client = (db as { $client?: unknown }).$client as
    | SqliteFunctionHost
    | undefined;
  if (!client || typeof client.function !== "function") return;
  if (salaryFnClients.has(client)) return;
  const bound =
    (which: "min" | "max") =>
    (minAmount: unknown, maxAmount: unknown, salary: unknown) => {
      const bounds = parseJobSalaryBounds({
        salaryMinAmount: typeof minAmount === "number" ? minAmount : null,
        salaryMaxAmount: typeof maxAmount === "number" ? maxAmount : null,
        salary: typeof salary === "string" ? salary : null,
      });
      return bounds ? bounds[which] : null;
    };
  client.function(SALARY_MIN_FN, { deterministic: true }, bound("min"));
  client.function(SALARY_MAX_FN, { deterministic: true }, bound("max"));
  salaryFnClients.add(client);
}

const salaryMinExpr = sql`${sql.raw(SALARY_MIN_FN)}(${jobs.salaryMinAmount}, ${jobs.salaryMaxAmount}, ${jobs.salary})`;
const salaryMaxExpr = sql`${sql.raw(SALARY_MAX_FN)}(${jobs.salaryMinAmount}, ${jobs.salaryMaxAmount}, ${jobs.salary})`;

function remoteTypeCondition(remoteType: RemoteTypeFilter): SQL {
  switch (remoteType) {
    case "remote":
      return or(
        eq(jobs.isRemote, true),
        like(jobs.workFromHomeType, "%remote%"),
        like(jobs.jobType, "%remote%"),
      )!;
    case "hybrid":
      return or(
        like(jobs.workFromHomeType, "%hybrid%"),
        like(jobs.jobType, "%hybrid%"),
      )!;
    case "onsite":
      return or(
        like(jobs.workFromHomeType, "%onsite%"),
        like(jobs.workFromHomeType, "%office%"),
        like(jobs.jobType, "%onsite%"),
        like(jobs.jobType, "%office%"),
        and(eq(jobs.isRemote, false), sql`${jobs.workFromHomeType} IS NULL`),
      )!;
  }
}

/**
 * Experience filter. An empty or missing list applies no condition. Otherwise
 * keeps the listed categories and, when includeUnknown is set, rows that are
 * not yet computed (NULL) or computed as "unknown".
 */
function experiencePriorityCondition(
  priorities: readonly ExperiencePriority[] | undefined,
  includeUnknown: boolean,
): SQL | undefined {
  if (!priorities || priorities.length === 0) return undefined;
  const matches = inArray(jobs.experiencePriority, [...new Set(priorities)]);
  if (!includeUnknown) return matches;
  return or(
    matches,
    isNull(jobs.experiencePriority),
    eq(jobs.experiencePriority, EXPERIENCE_PRIORITY_UNKNOWN),
  );
}

export interface PaginatedJobsResult {
  items: JobListItem[];
  total: number;
  filtered: number;
}

export interface JobFeedSort {
  key: JobFeedSortKey;
  direction: JobFeedSortDirection;
}

/** Non-status feed conditions (search, source, salary, experience, ...). */
function buildFeedFilterConditions(
  filters: JobFeedQueryFilters | undefined,
  openOnly: boolean,
): SQL[] {
  const conditions: SQL[] = [];

  if (openOnly) {
    conditions.push(isNull(jobs.closedAt));
  }

  if (filters?.search) {
    const term = `%${filters.search}%`;
    conditions.push(
      or(
        like(jobs.title, term),
        like(jobs.employer, term),
        like(jobs.jobDescription, term),
      )!,
    );
  }

  const quickSearch = filters?.quickSearch?.trim();
  if (quickSearch) {
    conditions.push(
      or(
        containsLiteral(jobs.title, quickSearch),
        containsLiteral(jobs.employer, quickSearch),
        containsLiteral(jobs.location, quickSearch),
      )!,
    );
  }

  if (filters?.sources && filters.sources.length > 0) {
    conditions.push(inArray(jobs.source, filters.sources));
  }

  if (filters?.location) {
    conditions.push(like(jobs.location, `%${filters.location}%`));
  }

  if (filters?.remoteType) {
    conditions.push(remoteTypeCondition(filters.remoteType));
  }

  // Range overlap on the effective salary bounds; jobs with no parseable
  // salary never match. Non-positive bounds mean "no bound", as in the UI.
  if (filters?.salaryMin != null && filters.salaryMin > 0) {
    conditions.push(sql`${salaryMaxExpr} >= ${filters.salaryMin}`);
  }

  if (filters?.salaryMax != null && filters.salaryMax > 0) {
    conditions.push(sql`${salaryMinExpr} <= ${filters.salaryMax}`);
  }

  if (filters?.sponsor) {
    conditions.push(sponsorCondition(filters.sponsor));
  }

  if (filters?.datePosted) {
    conditions.push(datePostedCondition(filters.datePosted));
  }

  if (filters?.savedSearchId) {
    conditions.push(
      inArray(jobs.id, jobIdsMatchingSavedSearch(filters.savedSearchId)),
    );
  }

  const experienceCondition = experiencePriorityCondition(
    filters?.experiencePriorities,
    filters?.includeUnknownExperience ?? true,
  );
  if (experienceCondition) {
    conditions.push(experienceCondition);
  }

  return conditions;
}

/** Nulls sort last in both directions, matching the client comparator. */
function nullsLast(
  column: AnyColumn | SQLWrapper,
  direction: JobFeedSortDirection,
): SQL[] {
  return [
    sql`${column} IS NULL`,
    direction === "asc" ? asc(column) : desc(column),
  ];
}

function feedOrderBy(sort: JobFeedSort | undefined): SQL[] {
  const tiebreak = [desc(jobs.discoveredAt), asc(jobs.id)];
  if (!sort) return tiebreak;
  const { key, direction } = sort;
  switch (key) {
    case "score":
      return [...nullsLast(jobs.suitabilityScore, direction), ...tiebreak];
    case "salary":
      return [
        ...nullsLast(salaryMaxExpr, direction),
        ...nullsLast(salaryMinExpr, direction),
        ...tiebreak,
      ];
    case "discoveredAt":
      return [...nullsLast(jobs.discoveredAt, direction), asc(jobs.id)];
    case "datePosted":
      return [...nullsLast(jobs.datePosted, direction), ...tiebreak];
    case "title":
      return [...nullsLast(sql`lower(${jobs.title})`, direction), ...tiebreak];
    case "employer":
      return [
        ...nullsLast(sql`lower(${jobs.employer})`, direction),
        ...tiebreak,
      ];
  }
}

/**
 * Filtered, optionally paginated feed of list items.
 * When `pageSize` is omitted every matching row is returned.
 */
export async function getFilteredJobListItems(args: {
  statuses?: JobStatus[];
  filters?: JobFeedQueryFilters;
  /** Exclude closed jobs (closedAt IS NOT NULL). */
  openOnly?: boolean;
  sort?: JobFeedSort;
  page?: number;
  pageSize?: number;
}): Promise<PaginatedJobsResult> {
  const { statuses, filters, openOnly = false, sort } = args;
  ensureSalaryFunctions();
  const conditions = buildFeedFilterConditions(filters, openOnly);

  const statusWhereClause =
    statuses && statuses.length > 0
      ? inArray(jobs.status, statuses)
      : undefined;
  if (statusWhereClause) {
    conditions.unshift(statusWhereClause);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [totalRow] = await (statusWhereClause
    ? db
        .select({ count: sql<number>`count(*)` })
        .from(jobs)
        .where(statusWhereClause)
    : db.select({ count: sql<number>`count(*)` }).from(jobs));
  const totalCount = totalRow?.count ?? 0;

  const countQuery = db.select({ count: sql<number>`count(*)` }).from(jobs);
  const [filteredRow] = whereClause
    ? await countQuery.where(whereClause)
    : await countQuery;
  const filteredCount = filteredRow?.count ?? 0;

  const paging =
    args.pageSize != null
      ? {
          limit: args.pageSize,
          offset: (Math.max(1, args.page ?? 1) - 1) * args.pageSize,
        }
      : undefined;
  const items = await selectListItems(whereClause, paging, feedOrderBy(sort));

  return { items, total: totalCount, filtered: filteredCount };
}

/**
 * Per-status counts of open jobs (closedAt IS NULL) matching the non-status
 * feed filters. Used for feed tab badges.
 */
export async function getOpenJobStatusCounts(
  filters?: JobFeedQueryFilters,
): Promise<Record<JobStatus, number>> {
  ensureSalaryFunctions();
  const conditions = buildFeedFilterConditions(filters, true);
  const rows = await db
    .select({ status: jobs.status, count: sql<number>`count(*)` })
    .from(jobs)
    .where(and(...conditions))
    .groupBy(jobs.status);

  const counts = emptyStatusCounts();
  for (const row of rows) {
    counts[row.status as JobStatus] = row.count;
  }
  return counts;
}

function emptyStatusCounts(): Record<JobStatus, number> {
  return {
    discovered: 0,
    processing: 0,
    ready: 0,
    applied: 0,
    in_progress: 0,
    skipped: 0,
    expired: 0,
  };
}

/**
 * Get a lightweight revision token for jobs list invalidation.
 */
export async function getJobsRevision(
  statuses?: JobStatus[],
): Promise<JobsRevisionResponse> {
  const statusFilter = normalizeStatusFilter(statuses);
  const whereClause =
    statuses && statuses.length > 0
      ? inArray(jobs.status, statuses)
      : undefined;

  const baseQuery = db
    .select({
      latestUpdatedAt: sql<string | null>`max(${jobs.updatedAt})`,
      total: sql<number>`count(*)`,
    })
    .from(jobs);
  const [row] = whereClause
    ? await baseQuery.where(whereClause)
    : await baseQuery;

  const latestUpdatedAt = row?.latestUpdatedAt ?? null;
  const total = row?.total ?? 0;
  const revision = `${latestUpdatedAt ?? "none"}:${total}:${statusFilter ?? "all"}`;

  return {
    revision,
    latestUpdatedAt,
    total,
    statusFilter,
  };
}

/**
 * Get a single job by ID.
 */
export async function getJobById(id: string): Promise<Job | null> {
  const [row] = await db.select().from(jobs).where(eq(jobs.id, id));
  return row ? mapRowToJob(row) : null;
}

export async function listJobSummariesByIds(jobIds: string[]): Promise<
  Array<{
    id: string;
    title: string;
    employer: string;
  }>
> {
  if (jobIds.length === 0) return [];

  return db
    .select({
      id: jobs.id,
      title: jobs.title,
      employer: jobs.employer,
    })
    .from(jobs)
    .where(inArray(jobs.id, jobIds));
}

/**
 * Get a job by its URL (for deduplication).
 */
export async function getJobByUrl(jobUrl: string): Promise<Job | null> {
  const [row] = await db.select().from(jobs).where(eq(jobs.jobUrl, jobUrl));
  return row ? mapRowToJob(row) : null;
}

/**
 * Get all known job URLs (for deduplication / crawler optimizations).
 */
export async function getAllJobUrls(): Promise<string[]> {
  const rows = await db.select({ jobUrl: jobs.jobUrl }).from(jobs);
  return rows.map((r) => r.jobUrl);
}

/** Maps each of the given job URLs that exists in the jobs table to its id. */
export async function getJobIdsByUrls(
  urls: string[],
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const uniqueUrls = Array.from(new Set(urls));
  for (let start = 0; start < uniqueUrls.length; start += 500) {
    const rows = await db
      .select({ id: jobs.id, jobUrl: jobs.jobUrl })
      .from(jobs)
      .where(inArray(jobs.jobUrl, uniqueUrls.slice(start, start + 500)));
    for (const row of rows) ids.set(row.jobUrl, row.id);
  }
  return ids;
}

/** Full job rows for the given ids, in chunks to stay under SQLite's limit. */
export async function getJobsByIds(jobIds: string[]): Promise<Job[]> {
  const found: Job[] = [];
  for (let start = 0; start < jobIds.length; start += 500) {
    const rows = await db
      .select()
      .from(jobs)
      .where(inArray(jobs.id, jobIds.slice(start, start + 500)));
    found.push(...rows.map(mapRowToJob));
  }
  return found;
}

async function insertJob(input: CreateJobInput): Promise<Job> {
  const id = randomUUID();
  const now = new Date().toISOString();

  await db.insert(jobs).values({
    id,
    source: input.source,
    sourceJobId: input.sourceJobId ?? null,
    jobUrlDirect: input.jobUrlDirect ?? null,
    datePosted: input.datePosted ?? null,
    title: input.title,
    employer: input.employer,
    employerUrl: input.employerUrl ?? null,
    jobUrl: input.jobUrl,
    applicationLink: input.applicationLink ?? null,
    disciplines: input.disciplines ?? null,
    deadline: input.deadline ?? null,
    salary: input.salary ?? null,
    location: input.location ?? null,
    degreeRequired: input.degreeRequired ?? null,
    starting: input.starting ?? null,
    jobDescription: input.jobDescription ?? null,
    jobType: input.jobType ?? null,
    salarySource: input.salarySource ?? null,
    salaryInterval: input.salaryInterval ?? null,
    salaryMinAmount: input.salaryMinAmount ?? null,
    salaryMaxAmount: input.salaryMaxAmount ?? null,
    salaryCurrency: input.salaryCurrency ?? null,
    isRemote: input.isRemote ?? null,
    jobLevel: input.jobLevel ?? null,
    jobFunction: input.jobFunction ?? null,
    listingType: input.listingType ?? null,
    emails: input.emails ?? null,
    companyIndustry: input.companyIndustry ?? null,
    companyLogo: input.companyLogo ?? null,
    companyUrlDirect: input.companyUrlDirect ?? null,
    companyAddresses: input.companyAddresses ?? null,
    companyNumEmployees: input.companyNumEmployees ?? null,
    companyRevenue: input.companyRevenue ?? null,
    companyDescription: input.companyDescription ?? null,
    skills: input.skills ?? null,
    experienceRange: input.experienceRange ?? null,
    companyRating: input.companyRating ?? null,
    companyReviewsCount: input.companyReviewsCount ?? null,
    vacancyCount: input.vacancyCount ?? null,
    workFromHomeType: input.workFromHomeType ?? null,
    experiencePriority: computeStoredExperiencePriority(input),
    status: "discovered",
    discoveredAt: now,
    createdAt: now,
    updatedAt: now,
  });

  const job = await getJobById(id);
  if (!job) {
    throw new Error(`Failed to retrieve newly created job with ID ${id}`);
  }
  return job;
}

function isJobUrlUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /UNIQUE constraint failed: jobs\.job_url/i.test(error.message);
}

async function tryInsertJob(input: CreateJobInput): Promise<Job | null> {
  try {
    return await insertJob(input);
  } catch (error) {
    if (isJobUrlUniqueViolation(error)) return null;
    throw error;
  }
}

/**
 * Create jobs (or return existing jobs for duplicate URLs).
 */
export async function createJobs(input: CreateJobInput): Promise<Job>;
export async function createJobs(
  inputs: CreateJobInput[],
): Promise<{ created: number; skipped: number }>;
export async function createJobs(
  inputOrInputs: CreateJobInput | CreateJobInput[],
): Promise<Job | { created: number; skipped: number }> {
  if (!Array.isArray(inputOrInputs)) {
    const inserted = await tryInsertJob(inputOrInputs);
    if (inserted) return inserted;
    const existing = await getJobByUrl(inputOrInputs.jobUrl);
    if (existing) return existing;
    throw new Error("Failed to create or resolve existing job by URL");
  }

  const byUrl = new Map<
    string,
    {
      input: CreateJobInput;
      count: number;
    }
  >();

  for (const input of inputOrInputs) {
    const existing = byUrl.get(input.jobUrl);
    if (existing) {
      existing.count += 1;
    } else {
      byUrl.set(input.jobUrl, { input, count: 1 });
    }
  }

  let created = 0;
  let skipped = 0;

  const uniqueUrls = Array.from(byUrl.keys());
  if (uniqueUrls.length === 0) {
    return { created, skipped };
  }

  const existingRows = await db
    .select({ jobUrl: jobs.jobUrl })
    .from(jobs)
    .where(inArray(jobs.jobUrl, uniqueUrls));
  const existingUrlSet = new Set(existingRows.map((row) => row.jobUrl));

  for (const { input, count } of byUrl.values()) {
    if (existingUrlSet.has(input.jobUrl)) {
      skipped += count;
      continue;
    }

    const inserted = await tryInsertJob(input);
    if (!inserted) {
      skipped += count;
      continue;
    }

    created += 1;
    skipped += count - 1;
  }

  return { created, skipped };
}

/**
 * Create a single job (or return existing if URL matches).
 */
export async function createJob(input: CreateJobInput): Promise<Job> {
  return createJobs(input);
}

/**
 * New experience_priority value when an update changes a detection input
 * (title, jobDescription, jobLevel); undefined when none of them change.
 */
async function recomputeExperiencePriority(
  id: string,
  input: UpdateJobInput,
): Promise<StoredExperiencePriority | undefined> {
  // jobLevel is not part of UpdateJobInput today but is honoured if passed.
  const changes = input as UpdateJobInput & { jobLevel?: string | null };
  if (
    changes.title === undefined &&
    changes.jobDescription === undefined &&
    changes.jobLevel === undefined
  ) {
    return undefined;
  }

  const [current] = await db
    .select({
      title: jobs.title,
      jobDescription: jobs.jobDescription,
      jobLevel: jobs.jobLevel,
    })
    .from(jobs)
    .where(eq(jobs.id, id));
  if (!current) return undefined;

  return computeStoredExperiencePriority({
    title: changes.title !== undefined ? changes.title : current.title,
    jobDescription:
      changes.jobDescription !== undefined
        ? changes.jobDescription
        : current.jobDescription,
    jobLevel:
      changes.jobLevel !== undefined ? changes.jobLevel : current.jobLevel,
  });
}

/**
 * Update a job.
 */
export async function updateJob(
  id: string,
  input: UpdateJobInput,
): Promise<Job | null> {
  const now = new Date().toISOString();
  const { resumeMatches, ...rest } = input;
  const experiencePriority = await recomputeExperiencePriority(id, input);

  await db
    .update(jobs)
    .set({
      ...rest,
      ...(experiencePriority ? { experiencePriority } : {}),
      ...(resumeMatches !== undefined
        ? { resumeMatchesJson: JSON.stringify(resumeMatches) }
        : {}),
      updatedAt: now,
      ...(input.status === "processing" ? { processedAt: now } : {}),
      ...(input.status === "applied" && !input.appliedAt
        ? { appliedAt: now }
        : {}),
    })
    .where(eq(jobs.id, id));

  return getJobById(id);
}

/**
 * Get job statistics by status.
 */
export async function getJobStats(): Promise<Record<JobStatus, number>> {
  const result = await db
    .select({
      status: jobs.status,
      count: sql<number>`count(*)`,
    })
    .from(jobs)
    .groupBy(jobs.status);

  const stats = emptyStatusCounts();

  for (const row of result) {
    stats[row.status as JobStatus] = row.count;
  }

  return stats;
}

/**
 * Get jobs ready for processing (discovered with description).
 */
export async function getJobsForProcessing(limit: number = 10): Promise<Job[]> {
  const rows = await db
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.status, "discovered"),
        sql`${jobs.jobDescription} IS NOT NULL`,
      ),
    )
    .orderBy(desc(jobs.discoveredAt))
    .limit(limit);

  return rows.map(mapRowToJob);
}

/**
 * Get discovered jobs missing a suitability score.
 */
export async function getUnscoredDiscoveredJobs(
  limit?: number,
): Promise<Job[]> {
  const query = db
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, "discovered"), isNull(jobs.suitabilityScore)))
    .orderBy(desc(jobs.discoveredAt));

  const rows =
    typeof limit === "number" ? await query.limit(limit) : await query;
  return rows.map(mapRowToJob);
}

/**
 * Delete jobs by status.
 */
export async function deleteJobsByStatus(status: JobStatus): Promise<number> {
  const result = await db.delete(jobs).where(eq(jobs.status, status)).run();
  return result.changes;
}

/**
 * Delete jobs with suitability score below threshold (excluding applied and in_progress jobs).
 */
export async function deleteJobsBelowScore(threshold: number): Promise<number> {
  const result = await db
    .delete(jobs)
    .where(
      and(
        lt(jobs.suitabilityScore, threshold),
        ne(jobs.status, "applied"),
        ne(jobs.status, "in_progress"),
      ),
    )
    .run();
  return result.changes;
}

// Helper to map database row to Job type
function mapRowToJob(row: typeof jobs.$inferSelect): Job {
  return {
    id: row.id,
    source: row.source as Job["source"],
    sourceJobId: row.sourceJobId ?? null,
    jobUrlDirect: row.jobUrlDirect ?? null,
    datePosted: row.datePosted ?? null,
    title: row.title,
    employer: row.employer,
    employerUrl: row.employerUrl,
    jobUrl: row.jobUrl,
    applicationLink: row.applicationLink,
    disciplines: row.disciplines,
    deadline: row.deadline,
    salary: row.salary,
    location: row.location,
    degreeRequired: row.degreeRequired,
    starting: row.starting,
    jobDescription: row.jobDescription,
    status: row.status as JobStatus,
    outcome: row.outcome ?? null,
    closedAt: row.closedAt ?? null,
    suitabilityScore: row.suitabilityScore,
    suitabilityReason: row.suitabilityReason,
    tailoredSummary: row.tailoredSummary,
    tailoredHeadline: row.tailoredHeadline ?? null,
    tailoredSkills: row.tailoredSkills ?? null,
    tailoredExperience: row.tailoredExperience ?? null,
    tailoredProjects: row.tailoredProjects ?? null,
    tailoredEducation: row.tailoredEducation ?? null,
    tailoredCertifications: row.tailoredCertifications ?? null,
    selectedProjectIds: row.selectedProjectIds ?? null,
    pdfPath: row.pdfPath,
    coverLetterPath: row.coverLetterPath ?? null,
    tracerLinksEnabled: row.tracerLinksEnabled ?? false,
    sponsorMatchScore: row.sponsorMatchScore ?? null,
    sponsorMatchNames: row.sponsorMatchNames ?? null,
    recommendedResumeId: row.recommendedResumeId ?? null,
    recommendedResumeName: row.recommendedResumeName ?? null,
    recommendedResumeScore: row.recommendedResumeScore ?? null,
    selectedResumeId: row.selectedResumeId ?? null,
    selectedResumeName: row.selectedResumeName ?? null,
    selectedResumeScore: row.selectedResumeScore ?? null,
    resumeMatches: row.resumeMatchesJson
      ? (() => {
          try {
            return JSON.parse(row.resumeMatchesJson) as Job["resumeMatches"];
          } catch {
            return null;
          }
        })()
      : null,
    jobType: row.jobType ?? null,
    salarySource: row.salarySource ?? null,
    salaryInterval: row.salaryInterval ?? null,
    salaryMinAmount: row.salaryMinAmount ?? null,
    salaryMaxAmount: row.salaryMaxAmount ?? null,
    salaryCurrency: row.salaryCurrency ?? null,
    isRemote: row.isRemote ?? null,
    jobLevel: row.jobLevel ?? null,
    jobFunction: row.jobFunction ?? null,
    listingType: row.listingType ?? null,
    emails: row.emails ?? null,
    companyIndustry: row.companyIndustry ?? null,
    companyLogo: row.companyLogo ?? null,
    companyUrlDirect: row.companyUrlDirect ?? null,
    companyAddresses: row.companyAddresses ?? null,
    companyNumEmployees: row.companyNumEmployees ?? null,
    companyRevenue: row.companyRevenue ?? null,
    companyDescription: row.companyDescription ?? null,
    skills: row.skills ?? null,
    experienceRange: row.experienceRange ?? null,
    experiencePriority: row.experiencePriority ?? null,
    companyRating: row.companyRating ?? null,
    companyReviewsCount: row.companyReviewsCount ?? null,
    vacancyCount: row.vacancyCount ?? null,
    workFromHomeType: row.workFromHomeType ?? null,
    autofillStatus: row.autofillStatus ?? null,
    autofillPlan: row.autofillPlan ?? null,
    autofillError: row.autofillError ?? null,
    autofillPreparedAt: row.autofillPreparedAt ?? null,
    discoveredAt: row.discoveredAt,
    processedAt: row.processedAt,
    appliedAt: row.appliedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
