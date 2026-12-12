import type { WatchlistEntry } from "@shared/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runWorkday: vi.fn(),
  runAtsBoards: vi.fn(),
  createJobs: vi.fn(),
  getJobIdsByUrls: vi.fn(),
  matchSavedSearchesStep: vi.fn(),
  markScraped: vi.fn(),
  getSetting: vi.fn(),
  getAllSettings: vi.fn(),
  runFirecrawlCareers: vi.fn(),
  setWatchlistContentHash: vi.fn(),
}));

vi.mock("@infra/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@server/repositories/jobs", () => ({
  createJobs: mocks.createJobs,
  getJobIdsByUrls: mocks.getJobIdsByUrls,
}));
vi.mock("@server/pipeline/steps/match-saved-searches", () => ({
  matchSavedSearchesStep: mocks.matchSavedSearchesStep,
}));
vi.mock("@server/repositories/settings", () => ({
  getSetting: mocks.getSetting,
  getAllSettings: mocks.getAllSettings,
}));
vi.mock("@server/repositories/watchlist", () => ({
  markScraped: mocks.markScraped,
  setWatchlistContentHash: mocks.setWatchlistContentHash,
}));
vi.mock("../../../../extractors/firecrawl-careers/src/run", () => ({
  runFirecrawlCareers: mocks.runFirecrawlCareers,
}));
vi.mock("../../../../extractors/workday/src/run", () => ({
  runWorkday: mocks.runWorkday,
}));
vi.mock("../../../../extractors/ats-boards/src/run", () => ({
  runAtsBoards: mocks.runAtsBoards,
}));

import { runWatchlistScrape } from "./watchlist-scraper";

const NOW = new Date("2026-06-01T12:00:00.000Z");
const plusMinutes = (minutes: number) =>
  new Date(NOW.getTime() + minutes * 60_000).toISOString();

const entry = (overrides: Partial<WatchlistEntry> = {}): WatchlistEntry => ({
  id: "e1",
  atsType: "workday",
  companyName: "Acme",
  careerUrl: "https://acme.wd1.myworkdayjobs.com/careers",
  enabled: true,
  lastScrapedAt: null,
  lastJobCount: 0,
  lastError: null,
  nextScrapeAt: null,
  intervalMinutes: 720,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const job = {
  title: "Engineer",
  jobUrl: "https://example.com/job/1",
} as never;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  mocks.getSetting.mockResolvedValue(null);
  mocks.getAllSettings.mockResolvedValue({ searchTerms: '["engineer"]' });
  mocks.createJobs.mockResolvedValue({ created: 1, skipped: 0 });
  mocks.getJobIdsByUrls.mockResolvedValue(
    new Map([["https://example.com/job/1", "job-1"]]),
  );
  mocks.matchSavedSearchesStep.mockResolvedValue({ matchRows: 1 });
});

describe("runWatchlistScrape: saved search matching", () => {
  it("matches imported jobs against saved searches", async () => {
    mocks.runWorkday.mockResolvedValue({ success: true, jobs: [job] });

    const result = await runWatchlistScrape(entry(), NOW);

    expect(result.error).toBeNull();
    expect(mocks.getJobIdsByUrls).toHaveBeenCalledWith([
      "https://example.com/job/1",
    ]);
    expect(mocks.matchSavedSearchesStep).toHaveBeenCalledWith({
      newJobIds: ["job-1"],
    });
  });

  it("still records a successful scrape when matching fails", async () => {
    mocks.runWorkday.mockResolvedValue({ success: true, jobs: [job] });
    mocks.matchSavedSearchesStep.mockRejectedValue(new Error("db busy"));

    const result = await runWatchlistScrape(entry(), NOW);

    expect(result).toMatchObject({ error: null, jobsImported: 1 });
    expect(mocks.markScraped).toHaveBeenCalledWith(
      "e1",
      1,
      undefined,
      expect.any(String),
    );
  });

  it("does not match when the scrape found no jobs", async () => {
    mocks.runWorkday.mockResolvedValue({ success: true, jobs: [] });

    await runWatchlistScrape(entry(), NOW);

    expect(mocks.matchSavedSearchesStep).not.toHaveBeenCalled();
  });
});

describe("runWatchlistScrape: custom careers pages", () => {
  const customEntry = () =>
    entry({
      atsType: "custom",
      careerUrl: "https://careers.example.com/jobs",
      contentHash: "old-hash",
    });

  it("passes the stored hash to the reader and saves the new one after import", async () => {
    mocks.runFirecrawlCareers.mockResolvedValue({
      success: true,
      jobs: [job],
      contentHash: "new-hash",
      extracted: true,
    });

    const result = await runWatchlistScrape(customEntry(), new Date(NOW));

    expect(mocks.runFirecrawlCareers).toHaveBeenCalledWith(
      expect.objectContaining({
        careerUrl: "https://careers.example.com/jobs",
        previousHash: "old-hash",
      }),
    );
    expect(mocks.createJobs).toHaveBeenCalledWith([job]);
    expect(mocks.setWatchlistContentHash).toHaveBeenCalledWith(
      "e1",
      "new-hash",
    );
    expect(result.error).toBeNull();
  });

  it("saves no hash when the reader fails, so the next run retries", async () => {
    mocks.runFirecrawlCareers.mockResolvedValue({
      success: false,
      jobs: [],
      extracted: false,
      error: "Firecrawl budget reached for this run",
    });

    const result = await runWatchlistScrape(customEntry(), new Date(NOW));

    expect(mocks.setWatchlistContentHash).not.toHaveBeenCalled();
    expect(result.error).toBe("Firecrawl budget reached for this run");
  });
});

describe("runWatchlistScrape: blocked retry", () => {
  it("sets next_scrape_at to 60 minutes out when Workday is blocked", async () => {
    mocks.runWorkday.mockResolvedValue({
      success: false,
      jobs: [],
      error: "Workday API returned 429 for https://acme",
      failure: "blocked",
    });

    const result = await runWatchlistScrape(
      entry({ intervalMinutes: 720 }),
      NOW,
    );

    expect(result).toEqual({
      jobsFound: 0,
      jobsImported: 0,
      error: "Workday API returned 429 for https://acme",
      blocked: true,
    });
    expect(mocks.markScraped).toHaveBeenCalledWith(
      "e1",
      0,
      "Workday API returned 429 for https://acme",
      plusMinutes(60),
    );
  });

  it("uses the normal interval for an ordinary Workday error", async () => {
    mocks.runWorkday.mockResolvedValue({
      success: false,
      jobs: [],
      error: "network down",
      failure: "error",
    });

    const result = await runWatchlistScrape(
      entry({ intervalMinutes: 720 }),
      NOW,
    );

    expect(result.blocked).toBe(false);
    expect(mocks.markScraped).toHaveBeenCalledWith(
      "e1",
      0,
      "network down",
      plusMinutes(720),
    );
  });

  it("records a thrown error without marking the site blocked", async () => {
    mocks.runWorkday.mockRejectedValue(new Error("boom"));

    const result = await runWatchlistScrape(entry(), NOW);

    expect(result.error).toBe("boom");
    expect(result.blocked).toBe(false);
    expect(mocks.markScraped).toHaveBeenCalledWith(
      "e1",
      0,
      "boom",
      plusMinutes(720),
    );
  });
});

describe("runWatchlistScrape: scheduling", () => {
  it("sets next_scrape_at from the entry's own interval on success", async () => {
    mocks.runWorkday.mockResolvedValue({ success: true, jobs: [job] });

    const result = await runWatchlistScrape(
      entry({ intervalMinutes: 60 }),
      NOW,
    );

    expect(result.error).toBeNull();
    expect(result.jobsFound).toBe(1);
    expect(mocks.createJobs).toHaveBeenCalledTimes(1);
    expect(mocks.markScraped).toHaveBeenCalledWith(
      "e1",
      1,
      undefined,
      plusMinutes(60),
    );
  });

  it("falls back to the global hours setting when the row has no interval", async () => {
    mocks.runWorkday.mockResolvedValue({ success: true, jobs: [] });
    mocks.getSetting.mockImplementation(async (key: string) =>
      key === "scrapeScheduleIntervalHours" ? "6" : null,
    );

    await runWatchlistScrape(entry({ intervalMinutes: undefined }), NOW);

    expect(mocks.markScraped).toHaveBeenCalledWith(
      "e1",
      0,
      undefined,
      plusMinutes(360),
    );
  });
});

describe("runWatchlistScrape: board platforms", () => {
  it.each([
    "greenhouse",
    "lever",
    "ashby",
  ] as const)("reads %s boards through the shared ATS reader", async (atsType) => {
    const url =
      atsType === "greenhouse"
        ? "https://boards.greenhouse.io/acme"
        : atsType === "lever"
          ? "https://jobs.lever.co/acme"
          : "https://jobs.ashbyhq.com/acme";
    mocks.runAtsBoards.mockResolvedValue({
      success: true,
      jobs: [job],
      targetOutcomes: [],
    });

    const result = await runWatchlistScrape(
      entry({ atsType, careerUrl: url, companyName: "Acme Co" }),
      NOW,
    );

    expect(mocks.runAtsBoards).toHaveBeenCalledWith({
      targets: [
        {
          company: "Acme Co",
          platform: atsType,
          token: "acme",
          careersUrl: url,
        },
      ],
      searchTerms: ["engineer"],
    });
    expect(result.jobsFound).toBe(1);
    expect(mocks.createJobs).toHaveBeenCalledTimes(1);
  });

  it("records an error without calling the reader when the token is missing", async () => {
    const result = await runWatchlistScrape(
      entry({ atsType: "ashby", careerUrl: "https://example.com/careers" }),
      NOW,
    );

    expect(mocks.runAtsBoards).not.toHaveBeenCalled();
    expect(result.error).toContain("ashby board token");
    expect(result.blocked).toBe(false);
  });

  it("marks a board entry as blocked when its target was refused", async () => {
    mocks.runAtsBoards.mockResolvedValue({
      success: false,
      jobs: [],
      error: "All 1 board requests failed: Acme (lever): HTTP 429",
      targetOutcomes: [
        { company: "Acme", platform: "lever", status: "blocked", jobCount: 0 },
      ],
    });

    const result = await runWatchlistScrape(
      entry({ atsType: "lever", careerUrl: "https://jobs.lever.co/acme" }),
      NOW,
    );

    expect(result.blocked).toBe(true);
    expect(mocks.markScraped).toHaveBeenCalledWith(
      "e1",
      0,
      "All 1 board requests failed: Acme (lever): HTTP 429",
      plusMinutes(60),
    );
  });
});
