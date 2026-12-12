import type { ExtractorSourceId } from "../extractors";
import type { Job, JobStatus } from "./jobs";

export const EXPERIENCE_PRIORITY_VALUES = [
  "entry_level",
  "1_2_years",
  "3_plus_years",
  "4_5_years",
  "5_plus_years",
  "8_plus_years",
] as const;

export type ExperiencePriority = (typeof EXPERIENCE_PRIORITY_VALUES)[number];

/** Display labels for each experience category, in canonical order. */
export const EXPERIENCE_PRIORITY_OPTIONS: ReadonlyArray<{
  value: ExperiencePriority;
  label: string;
}> = [
  { value: "entry_level", label: "Entry level" },
  { value: "1_2_years", label: "1-2 years" },
  { value: "3_plus_years", label: "3+ years" },
  { value: "4_5_years", label: "4-5 years" },
  { value: "5_plus_years", label: "5+ years" },
  { value: "8_plus_years", label: "8+ years" },
];

/** Stored when detection ran but found no experience signal. */
export const EXPERIENCE_PRIORITY_UNKNOWN = "unknown" as const;

/**
 * Values the jobs.experience_priority column can hold once computed.
 * A NULL column means detection has not run yet.
 */
export const STORED_EXPERIENCE_PRIORITY_VALUES = [
  ...EXPERIENCE_PRIORITY_VALUES,
  EXPERIENCE_PRIORITY_UNKNOWN,
] as const;

export type StoredExperiencePriority =
  (typeof STORED_EXPERIENCE_PRIORITY_VALUES)[number];

export function isExperiencePriority(
  value: unknown,
): value is ExperiencePriority {
  return (
    typeof value === "string" &&
    (EXPERIENCE_PRIORITY_VALUES as readonly string[]).includes(value)
  );
}

export interface PipelineConfig {
  topN: number; // Number of top jobs to process
  minSuitabilityScore: number; // Minimum score to auto-process
  sources: ExtractorSourceId[]; // Job sources to crawl
  experiencePriorities?: ExperiencePriority[];
  outputDir: string; // Directory for generated PDFs
  enableCrawling?: boolean;
  enableScoring?: boolean;
  enableImporting?: boolean;
  enableAutoTailoring?: boolean;
}

export interface PipelineRun {
  id: string;
  startedAt: string;
  completedAt: string | null;
  status: "running" | "completed" | "failed" | "cancelled";
  jobsDiscovered: number;
  jobsProcessed: number;
  errorMessage: string | null;
}

export interface PipelineStatusResponse {
  isRunning: boolean;
  lastRun: PipelineRun | null;
  nextScheduledRun: string | null;
}

// --- Score all (bulk scoring of unscored discovered jobs) ---

export type ScoreAllMode = "llm" | "heuristic";

export interface ScoreAllRequest {
  mode?: ScoreAllMode;
  limit?: number;
  dryRun?: boolean;
}

export interface ScoreAllDryRunResponse {
  eligibleCount: number;
  willScore: number;
  mode: ScoreAllMode;
  apiKeyConfigured: boolean;
}

export interface ScoreAllStartResponse {
  started: true;
  total: number;
}

export interface ScoreAllStatus {
  running: boolean;
  mode: ScoreAllMode | null;
  total: number;
  scored: number;
  failed: number;
  skipped: number;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  cancelled: boolean;
}

export interface ScoreAllCancelResponse {
  cancelled: boolean;
}

export type RemoteTypeFilter = "remote" | "hybrid" | "onsite";

export type DatePostedFilter = "24h" | "3d" | "7d" | "30d";

export interface JobFeedFilters {
  search?: string;
  sources?: string[];
  location?: string;
  remoteType?: RemoteTypeFilter;
  salaryMin?: number;
  salaryMax?: number;
  datePosted?: DatePostedFilter;
  // Only jobs matched by this saved search.
  savedSearchId?: string;
  // Experience categories to keep. Empty or omitted means no experience filter.
  experiencePriorities?: ExperiencePriority[];
  // With experiencePriorities set, also keep jobs whose category is
  // undetected (NULL) or "unknown". Defaults to true.
  includeUnknownExperience?: boolean;
}

export interface JobsListResponse<TJob = Job> {
  jobs: TJob[];
  total: number;
  filtered: number;
  page: number;
  pageSize: number;
  byStatus: Record<JobStatus, number>;
  revision: string;
}

export interface JobsRevisionResponse {
  revision: string;
  latestUpdatedAt: string | null;
  total: number;
  statusFilter: string | null;
}

export type JobAction = "skip" | "move_to_ready" | "rescore";

export type JobActionRequest =
  | {
      action: "skip" | "rescore";
      jobIds: string[];
    }
  | {
      action: "move_to_ready";
      jobIds: string[];
      options?: {
        force?: boolean;
      };
    };

export type JobActionResult =
  | {
      jobId: string;
      ok: true;
      job: Job;
    }
  | {
      jobId: string;
      ok: false;
      error: {
        code: string;
        message: string;
      };
    };

export interface JobActionResponse {
  action: JobAction;
  requested: number;
  succeeded: number;
  failed: number;
  results: JobActionResult[];
}

export type JobActionStreamEvent =
  | {
      type: "started";
      action: JobAction;
      requested: number;
      completed: number;
      succeeded: number;
      failed: number;
      requestId: string;
    }
  | {
      type: "progress";
      action: JobAction;
      requested: number;
      completed: number;
      succeeded: number;
      failed: number;
      result: JobActionResult;
      requestId: string;
    }
  | {
      type: "completed";
      action: JobAction;
      requested: number;
      completed: number;
      succeeded: number;
      failed: number;
      results: JobActionResult[];
      requestId: string;
    }
  | {
      type: "error";
      code: string;
      message: string;
      requestId: string;
    };

export interface BackupInfo {
  filename: string;
  type: "auto" | "manual";
  size: number;
  createdAt: string;
}

// --- Watchlist (ATS career page monitoring) ---

// Every platform a company can be tracked on. Platforms in
// WATCHLIST_SCRAPER_ATS_TYPES are scraped per entry by the watchlist scraper;
// Phenom, SuccessFactors, Avature and TalentBrew are read by the pipeline run
// from the per-platform watchlist settings.
export const ATS_TYPES = [
  "workday",
  "icims",
  "greenhouse",
  "lever",
  "ashby",
  "phenom",
  "successfactors",
  "avature",
  "talentbrew",
  "custom",
  "unknown",
] as const;
export type AtsType = (typeof ATS_TYPES)[number];

// Platforms the watchlist scraper (orchestrator watchlist-scraper.ts
// `scrapersByType`) has a direct scraper for. Keep the two lists in sync: an
// entry of any other type is never picked up by the scheduled or "scrape all"
// watchlist runs.
export const WATCHLIST_SCRAPER_ATS_TYPES = [
  "workday",
  "icims",
  "greenhouse",
  "lever",
  "ashby",
  "custom",
] as const satisfies readonly AtsType[];
export type WatchlistScraperAtsType =
  (typeof WATCHLIST_SCRAPER_ATS_TYPES)[number];

export function isWatchlistScraperAtsType(
  atsType: string,
): atsType is WatchlistScraperAtsType {
  return (WATCHLIST_SCRAPER_ATS_TYPES as readonly string[]).includes(atsType);
}

export interface WatchlistEntry {
  id: string;
  atsType: AtsType;
  companyName: string;
  careerUrl: string;
  enabled: boolean;
  lastScrapedAt: string | null;
  lastJobCount: number;
  lastError: string | null;
  // Null means due immediately. Minutes between scrapes; 60 marks priority.
  nextScrapeAt?: string | null;
  intervalMinutes?: number;
  // SHA-256 of the last markdown read for a custom careers page.
  contentHash?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WatchlistCreateInput {
  atsType: AtsType;
  companyName: string;
  careerUrl: string;
}

export interface WatchlistUpdateInput {
  companyName?: string;
  careerUrl?: string;
  enabled?: boolean;
}

export interface ScrapeScheduleConfig {
  enabled: boolean;
  intervalHours: number;
  nextRunAt: string | null;
}
