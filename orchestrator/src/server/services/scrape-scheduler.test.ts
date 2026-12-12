import type { WatchlistEntry } from "@shared/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listDueWatchlistEntries: vi.fn(),
  listWatchlistEntries: vi.fn(),
  setWatchlistInterval: vi.fn(),
  getSetting: vi.fn(),
  runWatchlistScrape: vi.fn(),
}));

vi.mock("@infra/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@server/repositories/watchlist", () => ({
  listDueWatchlistEntries: mocks.listDueWatchlistEntries,
  listWatchlistEntries: mocks.listWatchlistEntries,
  setWatchlistInterval: mocks.setWatchlistInterval,
}));
vi.mock("@server/repositories/settings", () => ({
  getSetting: mocks.getSetting,
}));
vi.mock("./watchlist-scraper", () => ({
  runWatchlistScrape: mocks.runWatchlistScrape,
}));

import {
  DEFAULT_INTERVAL_MINUTES,
  getScrapeScheduleConfig,
  PRIORITY_INTERVAL_MINUTES,
  runDueScrapes,
  setEntryPriority,
} from "./scrape-scheduler";

const NOW = new Date("2026-06-01T12:00:00.000Z");

const entry = (overrides: Partial<WatchlistEntry> = {}): WatchlistEntry => ({
  id: "e1",
  atsType: "greenhouse",
  companyName: "Acme",
  careerUrl: "https://boards.greenhouse.io/acme",
  enabled: true,
  lastScrapedAt: null,
  lastJobCount: 0,
  lastError: null,
  nextScrapeAt: null,
  intervalMinutes: DEFAULT_INTERVAL_MINUTES,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const scrapeResult = (jobsFound = 0, blocked = false) => ({
  jobsFound,
  jobsImported: jobsFound,
  error: blocked ? "blocked" : null,
  blocked,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSetting.mockResolvedValue(null);
  mocks.runWatchlistScrape.mockResolvedValue(scrapeResult());
});

describe("runDueScrapes: due selection", () => {
  it("asks the repository for entries due at the given time", async () => {
    mocks.listDueWatchlistEntries.mockResolvedValue([]);

    const summary = await runDueScrapes({ now: NOW });

    expect(mocks.listDueWatchlistEntries).toHaveBeenCalledWith(
      NOW.toISOString(),
    );
    expect(mocks.runWatchlistScrape).not.toHaveBeenCalled();
    expect(summary).toEqual({
      entriesScraped: 0,
      totalFound: 0,
      totalImported: 0,
      blocked: 0,
    });
  });

  it("scrapes only the due entries, passing the same clock to each scrape", async () => {
    const due = [entry({ id: "a" }), entry({ id: "b", atsType: "lever" })];
    mocks.listDueWatchlistEntries.mockResolvedValue(due);
    mocks.runWatchlistScrape
      .mockResolvedValueOnce(scrapeResult(2))
      .mockResolvedValueOnce(scrapeResult(3));

    const summary = await runDueScrapes({ now: NOW });

    expect(mocks.runWatchlistScrape).toHaveBeenCalledTimes(2);
    expect(mocks.runWatchlistScrape).toHaveBeenNthCalledWith(1, due[0], NOW);
    expect(mocks.runWatchlistScrape).toHaveBeenNthCalledWith(2, due[1], NOW);
    expect(summary).toEqual({
      entriesScraped: 2,
      totalFound: 5,
      totalImported: 5,
      blocked: 0,
    });
  });

  it("counts blocked entries in the summary", async () => {
    mocks.listDueWatchlistEntries.mockResolvedValue([
      entry({ id: "a", atsType: "workday" }),
      entry({ id: "b", atsType: "workday" }),
    ]);
    mocks.runWatchlistScrape
      .mockResolvedValueOnce(scrapeResult(0, true))
      .mockResolvedValueOnce(scrapeResult(1));

    const summary = await runDueScrapes({ now: NOW, sleep: vi.fn() });

    expect(summary.blocked).toBe(1);
    expect(summary.entriesScraped).toBe(2);
  });
});

describe("runDueScrapes: Workday pacing", () => {
  const workday = (id: string) => entry({ id, atsType: "workday" });

  it("pauses between Workday companies, between 3 and 5 seconds", async () => {
    mocks.listDueWatchlistEntries.mockResolvedValue([
      workday("a"),
      workday("b"),
      workday("c"),
    ]);
    const sleep = vi.fn().mockResolvedValue(undefined);

    await runDueScrapes({ now: NOW, sleep, random: () => 0 });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenNthCalledWith(1, 3000);
    expect(sleep).toHaveBeenNthCalledWith(2, 3000);

    sleep.mockClear();
    mocks.runWatchlistScrape.mockClear();
    await runDueScrapes({ now: NOW, sleep, random: () => 0.999 });
    for (const [ms] of sleep.mock.calls) {
      expect(ms).toBeGreaterThanOrEqual(3000);
      expect(ms).toBeLessThanOrEqual(5000);
    }
  });

  it("does not pause before the first Workday company or for other platforms", async () => {
    mocks.listDueWatchlistEntries.mockResolvedValue([
      entry({ id: "g", atsType: "greenhouse" }),
      workday("w1"),
    ]);
    const sleep = vi.fn().mockResolvedValue(undefined);

    await runDueScrapes({ now: NOW, sleep });

    expect(sleep).not.toHaveBeenCalled();
    expect(mocks.runWatchlistScrape).toHaveBeenCalledTimes(2);
  });
});

describe("setEntryPriority", () => {
  it("marks an entry as priority with a 60 minute interval", async () => {
    await setEntryPriority("e1", true);
    expect(mocks.setWatchlistInterval).toHaveBeenCalledWith(
      "e1",
      PRIORITY_INTERVAL_MINUTES,
    );
    expect(PRIORITY_INTERVAL_MINUTES).toBe(60);
  });

  it("returns an entry to the 720 minute default", async () => {
    await setEntryPriority("e1", false);
    expect(mocks.setWatchlistInterval).toHaveBeenCalledWith("e1", 720);
    expect(DEFAULT_INTERVAL_MINUTES).toBe(720);
  });
});

describe("getScrapeScheduleConfig", () => {
  it("reports the earliest next scrape among enabled entries", async () => {
    mocks.getSetting.mockImplementation(async (key: string) =>
      key === "scrapeScheduleEnabled" ? "true" : null,
    );
    mocks.listWatchlistEntries.mockResolvedValue([
      entry({ id: "a", nextScrapeAt: "2026-06-01T15:00:00.000Z" }),
      entry({ id: "b", nextScrapeAt: "2026-06-01T13:00:00.000Z" }),
      entry({
        id: "c",
        enabled: false,
        nextScrapeAt: "2026-06-01T09:00:00.000Z",
      }),
    ]);

    const config = await getScrapeScheduleConfig();

    expect(config.enabled).toBe(true);
    expect(config.nextRunAt).toBe("2026-06-01T13:00:00.000Z");
  });

  it("reports no next run when the schedule is disabled", async () => {
    mocks.getSetting.mockResolvedValue("false");
    mocks.listWatchlistEntries.mockResolvedValue([entry()]);

    const config = await getScrapeScheduleConfig();

    expect(config.enabled).toBe(false);
    expect(config.nextRunAt).toBeNull();
  });
});
