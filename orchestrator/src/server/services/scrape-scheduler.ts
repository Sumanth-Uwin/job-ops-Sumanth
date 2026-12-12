import { logger } from "@infra/logger";
import * as settingsRepo from "@server/repositories/settings";
import * as watchlistRepo from "@server/repositories/watchlist";
import { runWatchlistScrape } from "./watchlist-scraper";

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let tickInProgress = false;

const CHECK_INTERVAL_MS = 60_000;
export const PRIORITY_INTERVAL_MINUTES = 60;
export const DEFAULT_INTERVAL_MINUTES = 720;
// Workday asks for a slow pace: pause 3 to 5 seconds between companies.
const WORKDAY_PAUSE_MIN_MS = 3_000;
const WORKDAY_PAUSE_MAX_MS = 5_000;

export interface DueScrapeOptions {
  now?: Date;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface DueScrapeSummary {
  entriesScraped: number;
  totalFound: number;
  totalImported: number;
  blocked: number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

async function getScrapeScheduleEnabled(): Promise<boolean> {
  const val = await settingsRepo.getSetting("scrapeScheduleEnabled");
  return val === "true";
}

async function getScrapeIntervalHours(): Promise<number> {
  const val = await settingsRepo.getSetting("scrapeScheduleIntervalHours");
  const parsed = val ? Number.parseInt(val, 10) : 12;
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 12;
}

// The earliest next_scrape_at among enabled entries. An entry with no due
// time is due now, so the result is now in that case.
async function getNextRunAt(): Promise<string | null> {
  const entries = (await watchlistRepo.listWatchlistEntries()).filter(
    (e) => e.enabled,
  );
  if (entries.length === 0) return null;
  if (entries.some((e) => !e.nextScrapeAt)) return new Date().toISOString();
  const times = entries
    .map((e) => e.nextScrapeAt as string)
    .sort((a, b) => a.localeCompare(b));
  return times[0] ?? null;
}

// Scrapes every enabled entry whose next_scrape_at is unset or in the past.
// Each scrape sets its own next_scrape_at, so entries are never picked twice.
export async function runDueScrapes(
  options: DueScrapeOptions = {},
): Promise<DueScrapeSummary> {
  const now = options.now ?? new Date();
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const due = await watchlistRepo.listDueWatchlistEntries(now.toISOString());

  const summary: DueScrapeSummary = {
    entriesScraped: 0,
    totalFound: 0,
    totalImported: 0,
    blocked: 0,
  };
  let workdayRuns = 0;
  for (const entry of due) {
    // Workday runs one company at a time with a pause between companies.
    if (entry.atsType === "workday") {
      if (workdayRuns > 0) {
        const span = WORKDAY_PAUSE_MAX_MS - WORKDAY_PAUSE_MIN_MS;
        await sleep(WORKDAY_PAUSE_MIN_MS + random() * span);
      }
      workdayRuns += 1;
    }

    const result = await runWatchlistScrape(entry, now);
    summary.entriesScraped += 1;
    summary.totalFound += result.jobsFound;
    summary.totalImported += result.jobsImported;
    if (result.blocked) summary.blocked += 1;
  }
  return summary;
}

async function tick(): Promise<void> {
  if (tickInProgress) return;
  tickInProgress = true;
  try {
    const enabled = await getScrapeScheduleEnabled();
    if (!enabled) return;

    const summary = await runDueScrapes();
    if (summary.entriesScraped > 0) {
      logger.info("Scheduled watchlist scrape completed", { ...summary });
    }
  } catch (error) {
    logger.warn("Scheduled scrape tick failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    tickInProgress = false;
  }
}

// Priority entries are scraped every 60 minutes. Others use the default of 720.
export async function setEntryPriority(
  id: string,
  priority: boolean,
): Promise<void> {
  await watchlistRepo.setWatchlistInterval(
    id,
    priority ? PRIORITY_INTERVAL_MINUTES : DEFAULT_INTERVAL_MINUTES,
  );
}

export function startScrapeScheduler(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => void tick(), CHECK_INTERVAL_MS);
  logger.info("Scrape scheduler started", {
    checkIntervalMs: CHECK_INTERVAL_MS,
  });
}

export function stopScrapeScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
    logger.info("Scrape scheduler stopped");
  }
}

export async function updateScheduleSettings(args: {
  enabled?: boolean;
  intervalHours?: number;
}): Promise<{
  enabled: boolean;
  intervalHours: number;
  nextRunAt: string | null;
}> {
  if (args.enabled !== undefined) {
    await settingsRepo.setSetting(
      "scrapeScheduleEnabled",
      String(args.enabled),
    );
  }
  if (args.intervalHours !== undefined && args.intervalHours >= 1) {
    await settingsRepo.setSetting(
      "scrapeScheduleIntervalHours",
      String(args.intervalHours),
    );
  }

  const enabled = await getScrapeScheduleEnabled();
  const intervalHours = await getScrapeIntervalHours();

  return {
    enabled,
    intervalHours,
    nextRunAt: enabled ? await getNextRunAt() : null,
  };
}

export async function getScrapeScheduleConfig(): Promise<{
  enabled: boolean;
  intervalHours: number;
  nextRunAt: string | null;
}> {
  const enabled = await getScrapeScheduleEnabled();
  const intervalHours = await getScrapeIntervalHours();
  const nextRunAt = enabled ? await getNextRunAt() : null;
  return { enabled, intervalHours, nextRunAt };
}
