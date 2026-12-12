import { logger } from "@infra/logger";
import { sanitizeUnknown } from "@infra/sanitize";
import { matchSavedSearchesStep } from "@server/pipeline/steps/match-saved-searches";
import { createJobs, getJobIdsByUrls } from "@server/repositories/jobs";
import * as settingsRepo from "@server/repositories/settings";
import * as watchlistRepo from "@server/repositories/watchlist";
import {
  type CreateJobInput,
  isWatchlistScraperAtsType,
  type WatchlistEntry,
  type WatchlistScraperAtsType,
} from "@shared/types";
import type { BoardProvider } from "../../../../extractors/ats-boards/src/boards";
import {
  createRunBudget,
  type RunBudget,
  readFirecrawlEnv,
} from "../../../../extractors/firecrawl-careers/src/budget";
import { boardTokenFromUrl } from "./targets-seed";

// "blocked" means the site refused us with 429 or 403. Those entries retry
// after BLOCKED_RETRY_MINUTES instead of their normal interval.
export const BLOCKED_RETRY_MINUTES = 60;
const DEFAULT_INTERVAL_MINUTES = 720;

export interface ScraperResult {
  jobs: CreateJobInput[];
  error?: string;
  failure?: "blocked" | "error";
  // Set by readers that track page changes. Stored after the jobs are imported.
  contentHash?: string;
}

export interface WatchlistScrapeResult {
  jobsFound: number;
  jobsImported: number;
  error: string | null;
  blocked: boolean;
}

type WatchlistScraper = (
  entry: WatchlistEntry,
  searchTerms: string[],
  now: Date,
) => Promise<ScraperResult>;

async function scrapeWorkday(
  entry: WatchlistEntry,
  searchTerms: string[],
): Promise<ScraperResult> {
  const { runWorkday } = await import("../../../../extractors/workday/src/run");
  const result = await runWorkday({
    careerUrl: entry.careerUrl,
    companyName: entry.companyName,
    searchTerms,
  });
  if (!result.success) {
    return {
      jobs: [],
      error: result.error,
      failure: result.failure ?? "error",
    };
  }
  return { jobs: result.jobs };
}

// Greenhouse, Lever and Ashby share one reader. The entry's career URL holds
// the board token, which the reader needs.
async function scrapeBoard(
  provider: BoardProvider,
  entry: WatchlistEntry,
  searchTerms: string[],
): Promise<ScraperResult> {
  const token = boardTokenFromUrl(provider, entry.careerUrl);
  if (!token) {
    return {
      jobs: [],
      error: `No ${provider} board token in ${entry.careerUrl}`,
    };
  }
  const { runAtsBoards } = await import(
    "../../../../extractors/ats-boards/src/run"
  );
  const result = await runAtsBoards({
    targets: [
      {
        company: entry.companyName,
        platform: provider,
        token,
        careersUrl: entry.careerUrl,
      },
    ],
    searchTerms,
  });
  if (!result.success) {
    const blocked = result.targetOutcomes.some((o) => o.status === "blocked");
    return {
      jobs: [],
      error: result.error ?? `${provider} board scrape failed`,
      failure: blocked ? "blocked" : "error",
    };
  }
  return { jobs: result.jobs };
}

function scrapeGreenhouse(entry: WatchlistEntry, searchTerms: string[]) {
  return scrapeBoard("greenhouse", entry, searchTerms);
}

function scrapeLever(entry: WatchlistEntry, searchTerms: string[]) {
  return scrapeBoard("lever", entry, searchTerms);
}

function scrapeAshby(entry: WatchlistEntry, searchTerms: string[]) {
  return scrapeBoard("ashby", entry, searchTerms);
}

async function scrapeIcims(
  entry: WatchlistEntry,
  searchTerms: string[],
): Promise<ScraperResult> {
  const { runIcims } = await import("../../../../extractors/icims/src/run");
  const result = await runIcims({
    careerUrl: entry.careerUrl,
    companyName: entry.companyName,
    searchTerms,
  });
  if (!result.success) {
    return { jobs: [], error: result.error };
  }
  return { jobs: result.jobs };
}

// Each scheduler run shares one `now` Date across its due entries (see
// runDueScrapes), so a WeakMap keyed on it gives every run its own budget.
const firecrawlBudgets = new WeakMap<Date, RunBudget>();

function firecrawlBudgetFor(now: Date): RunBudget {
  let budget = firecrawlBudgets.get(now);
  if (!budget) {
    budget = createRunBudget(readFirecrawlEnv().runBudgetUsd);
    firecrawlBudgets.set(now, budget);
  }
  return budget;
}

// Custom careers pages with no known ATS, read with Firecrawl. The stored
// content hash decides whether the jobs are extracted again.
async function scrapeCustom(
  entry: WatchlistEntry,
  _searchTerms: string[],
  now: Date,
): Promise<ScraperResult> {
  const { apiKey } = readFirecrawlEnv();
  const { runFirecrawlCareers } = await import(
    "../../../../extractors/firecrawl-careers/src/run"
  );
  const result = await runFirecrawlCareers({
    careerUrl: entry.careerUrl,
    companyName: entry.companyName,
    previousHash: entry.contentHash ?? null,
    budget: firecrawlBudgetFor(now),
    apiKey,
  });
  if (!result.success) {
    return { jobs: [], error: result.error };
  }
  return { jobs: result.jobs, contentHash: result.contentHash };
}

// Workday, iCIMS, the three board platforms and custom careers pages are
// scraped here. Phenom and SuccessFactors are read by the pipeline run instead.
// Keyed by WATCHLIST_SCRAPER_ATS_TYPES so the compiler catches drift with the
// due-list / "Scrape all" filters that rely on that shared list.
const scrapersByType: Record<WatchlistScraperAtsType, WatchlistScraper> = {
  workday: scrapeWorkday,
  icims: scrapeIcims,
  greenhouse: scrapeGreenhouse,
  lever: scrapeLever,
  ashby: scrapeAshby,
  custom: scrapeCustom,
};

async function getSearchTerms(): Promise<string[]> {
  const settings = await settingsRepo.getAllSettings();
  const raw = settings.searchTerms;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // fall through
    }
  }
  const fallback = process.env.JOBSPY_SEARCH_TERMS || "web developer";
  return fallback
    .split("|")
    .map((t) => t.trim())
    .filter(Boolean);
}

function addMinutes(from: Date, minutes: number): string {
  return new Date(from.getTime() + minutes * 60_000).toISOString();
}

// The entry's own interval is used when it has one. Otherwise the global
// "scrape every N hours" setting is the fallback.
async function resolveIntervalMinutes(entry: WatchlistEntry): Promise<number> {
  const own = entry.intervalMinutes;
  if (own !== undefined && Number.isInteger(own) && own > 0) return own;
  const raw = await settingsRepo.getSetting("scrapeScheduleIntervalHours");
  const hours = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(hours) && hours >= 1
    ? hours * 60
    : DEFAULT_INTERVAL_MINUTES;
}

// Records the outcome and sets next_scrape_at. A blocked site is retried
// sooner than its normal interval.
async function finishScrape(
  entry: WatchlistEntry,
  now: Date,
  jobCount: number,
  error: string | null,
  blocked: boolean,
): Promise<void> {
  const minutes = blocked
    ? BLOCKED_RETRY_MINUTES
    : await resolveIntervalMinutes(entry);
  await watchlistRepo.markScraped(
    entry.id,
    jobCount,
    error ?? undefined,
    addMinutes(now, minutes),
  );
}

// Watchlist imports bypass the pipeline's import step, so match them against
// enabled saved searches here; otherwise they never pass pipeline selection.
// Matching is idempotent, so re-seen jobs are simply left as they are.
// A failure here is logged and never fails the scrape.
async function matchImportedJobs(
  entry: WatchlistEntry,
  jobs: CreateJobInput[],
): Promise<void> {
  try {
    const idsByUrl = await getJobIdsByUrls(jobs.map((job) => job.jobUrl));
    await matchSavedSearchesStep({ newJobIds: [...idsByUrl.values()] });
  } catch (error) {
    logger.warn("Could not match watchlist jobs to saved searches", {
      id: entry.id,
      error: sanitizeUnknown(error),
    });
  }
}

export async function runWatchlistScrape(
  entry: WatchlistEntry,
  now: Date = new Date(),
): Promise<WatchlistScrapeResult> {
  const scraper = isWatchlistScraperAtsType(entry.atsType)
    ? scrapersByType[entry.atsType]
    : undefined;
  if (!scraper) {
    const error = `Unknown ATS type: ${entry.atsType}`;
    await finishScrape(entry, now, 0, error, false);
    return { jobsFound: 0, jobsImported: 0, error, blocked: false };
  }

  try {
    const searchTerms = await getSearchTerms();
    const result = await scraper(entry, searchTerms, now);

    if (result.error) {
      const blocked = result.failure === "blocked";
      if (blocked) {
        logger.warn("Watchlist scrape blocked, retrying later", {
          id: entry.id,
          atsType: entry.atsType,
          retryInMinutes: BLOCKED_RETRY_MINUTES,
        });
      }
      await finishScrape(entry, now, 0, result.error, blocked);
      return { jobsFound: 0, jobsImported: 0, error: result.error, blocked };
    }

    let imported = 0;
    if (result.jobs.length > 0) {
      const outcome = await createJobs(result.jobs);
      imported = outcome.created;
      await matchImportedJobs(entry, result.jobs);
    }

    // Stored after the import, so a failed import is read again next run.
    if (result.contentHash) {
      await watchlistRepo.setWatchlistContentHash(entry.id, result.contentHash);
    }

    await finishScrape(entry, now, result.jobs.length, null, false);

    logger.info("Watchlist scrape completed", {
      id: entry.id,
      atsType: entry.atsType,
      companyName: entry.companyName,
      jobsFound: result.jobs.length,
      jobsImported: imported,
    });

    return {
      jobsFound: result.jobs.length,
      jobsImported: imported,
      error: null,
      blocked: false,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown scrape error";
    logger.warn("Watchlist scrape failed", {
      id: entry.id,
      atsType: entry.atsType,
      error: sanitizeUnknown(error),
    });
    await finishScrape(entry, now, 0, message, false);
    return { jobsFound: 0, jobsImported: 0, error: message, blocked: false };
  }
}
