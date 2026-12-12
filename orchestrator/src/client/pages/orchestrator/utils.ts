import {
  type AppSettings,
  type JobListItem,
  type JobSource,
  type JobStatus,
  parseJobSalaryBounds,
} from "@shared/types";
import type { FilterTab, JobSort, SalaryFilter } from "./constants";
import {
  DEFAULT_PIPELINE_SOURCES,
  orderedFilterSources,
  orderedSources,
} from "./constants";

const dateValue = (value: string | null) => {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const compareString = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "base" });
const compareNumber = (a: number, b: number) => a - b;

export const clampNumber = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

/** Effective salary range; same parser the server feed filter uses. */
export const parseSalaryBounds = (
  job: JobListItem,
): { min: number; max: number } | null => parseJobSalaryBounds(job);

export const compareJobs = (a: JobListItem, b: JobListItem, sort: JobSort) => {
  let value = 0;

  switch (sort.key) {
    case "title":
      value = compareString(a.title, b.title);
      break;
    case "employer":
      value = compareString(a.employer, b.employer);
      break;
    case "score": {
      const aScore = a.suitabilityScore;
      const bScore = b.suitabilityScore;

      if (aScore == null && bScore == null) {
        value = 0;
        break;
      }
      if (aScore == null) return 1;
      if (bScore == null) return -1;
      value = compareNumber(aScore, bScore);
      break;
    }
    case "salary": {
      const aSalary = parseSalaryBounds(a);
      const bSalary = parseSalaryBounds(b);
      if (aSalary == null && bSalary == null) {
        value = 0;
        break;
      }
      if (aSalary == null) return 1;
      if (bSalary == null) return -1;
      value = compareNumber(aSalary.max, bSalary.max);
      if (value === 0) {
        value = compareNumber(aSalary.min, bSalary.min);
      }
      break;
    }
    case "discoveredAt": {
      const aDate = dateValue(a.discoveredAt);
      const bDate = dateValue(b.discoveredAt);
      if (aDate == null && bDate == null) {
        value = 0;
        break;
      }
      if (aDate == null) return 1;
      if (bDate == null) return -1;
      value = compareNumber(aDate, bDate);
      break;
    }
    case "datePosted": {
      const aDate = dateValue(a.datePosted);
      const bDate = dateValue(b.datePosted);
      if (aDate == null && bDate == null) {
        value = 0;
        break;
      }
      if (aDate == null) return 1;
      if (bDate == null) return -1;
      value = compareNumber(aDate, bDate);
      break;
    }
    default:
      value = 0;
  }

  if (value !== 0) return sort.direction === "asc" ? value : -value;
  return a.id.localeCompare(b.id);
};

export const jobMatchesQuery = (job: JobListItem, query: string) => {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  const haystack = [
    job.title,
    job.employer,
    job.location,
    job.source,
    job.status,
    job.jobType,
    job.jobFunction,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(normalized);
};

export const getJobCounts = (
  jobs: JobListItem[],
): Record<FilterTab, number> => {
  const byTab: Record<FilterTab, number> = {
    ready: 0,
    discovered: 0,
    applied: 0,
    all: jobs.length,
  };

  for (const job of jobs) {
    if (job.closedAt != null) continue;
    if (job.status === "in_progress") continue;
    if (job.status === "ready" || job.status === "processing") byTab.ready += 1;
    if (job.status === "applied") byTab.applied += 1;
    if (job.status === "discovered" || job.status === "processing")
      byTab.discovered += 1;
  }

  return byTab;
};

/**
 * Tab badge counts from server-side per-status counts of open jobs, so badges
 * reflect every matching job rather than only the current page.
 */
export const getTabCountsFromStatusCounts = (
  counts: Record<JobStatus, number>,
): Record<FilterTab, number> => ({
  ready: counts.ready + counts.processing,
  discovered: counts.discovered + counts.processing,
  applied: counts.applied,
  all: Object.values(counts).reduce((sum, count) => sum + count, 0),
});

export const getSourcesWithJobs = (jobs: JobListItem[]): JobSource[] => {
  const seen = new Set<JobSource>();
  for (const job of jobs) {
    seen.add(job.source);
  }
  return orderedFilterSources.filter((source) => seen.has(source));
};

export const getEnabledSources = (
  settings: AppSettings | null,
): JobSource[] => {
  if (!settings) return [...orderedSources];

  const enabled: JobSource[] = [];
  const hasAdzunaAuth = Boolean(
    settings.adzunaAppId?.trim() && settings.adzunaAppKeyHint,
  );

  for (const source of orderedSources) {
    if (source === "adzuna") {
      if (hasAdzunaAuth) enabled.push(source);
      continue;
    }
    if (
      source === "hiringcafe" ||
      source === "startupjobs" ||
      source === "workingnomads" ||
      source === "workday" ||
      source === "icims" ||
      source === "indeed" ||
      source === "linkedin" ||
      source === "glassdoor"
    ) {
      enabled.push(source);
    }
  }

  return enabled.length > 0 ? enabled : [...DEFAULT_PIPELINE_SOURCES];
};

const positiveOrUndefined = (value: number | null) =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;

/**
 * Server feed salary bounds for the salary filter. Only the bound(s) the
 * selected mode uses are sent, so a stale min/max from another mode does not
 * leak into the query. Non-positive values mean "no bound".
 */
export const salaryFilterToFeedBounds = (
  filter: SalaryFilter,
): { salaryMin?: number; salaryMax?: number } => {
  const min = positiveOrUndefined(filter.min);
  const max = positiveOrUndefined(filter.max);
  if (filter.mode === "at_least") return { salaryMin: min };
  if (filter.mode === "at_most") return { salaryMax: max };
  return { salaryMin: min, salaryMax: max };
};
