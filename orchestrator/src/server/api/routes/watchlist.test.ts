import type { Server } from "node:http";
import type { AtsType, WatchlistEntry } from "@shared/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer, stopServer } from "./test-utils";

// No real scrape runs: the scraper is replaced and the entry list is stubbed.
const mockRunWatchlistScrape = vi.fn();
vi.mock("@server/services/watchlist-scraper", () => ({
  runWatchlistScrape: mockRunWatchlistScrape,
}));

const mockListWatchlistEntries = vi.fn();
vi.mock("@server/repositories/watchlist", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@server/repositories/watchlist")
  >()),
  listWatchlistEntries: mockListWatchlistEntries,
}));

function entry(atsType: AtsType, enabled = true): WatchlistEntry {
  return {
    id: `${atsType}-${enabled ? "on" : "off"}`,
    atsType,
    companyName: `Company ${atsType}`,
    careerUrl: `https://example.com/${atsType}`,
    enabled,
    lastScrapedAt: null,
    lastJobCount: 0,
    lastError: null,
    nextScrapeAt: null,
    intervalMinutes: 720,
    contentHash: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe.sequential("POST /api/watchlist/scrape-all", () => {
  let server: Server;
  let baseUrl: string;
  let closeDb: () => void;
  let tempDir: string;

  beforeEach(async () => {
    ({ server, baseUrl, closeDb, tempDir } = await startServer());
    mockRunWatchlistScrape.mockResolvedValue({
      jobsFound: 0,
      jobsImported: 0,
    });
  });

  afterEach(async () => {
    await stopServer({ server, closeDb, tempDir });
    vi.clearAllMocks();
  });

  it("scrapes only enabled entries whose platform has a watchlist scraper", async () => {
    mockListWatchlistEntries.mockResolvedValue([
      entry("workday"),
      entry("icims"),
      entry("greenhouse"),
      entry("lever"),
      entry("ashby"),
      entry("custom"),
      entry("phenom"),
      entry("successfactors"),
      entry("avature"),
      entry("talentbrew"),
      entry("unknown"),
      entry("workday", false),
    ]);

    const res = await fetch(`${baseUrl}/api/watchlist/scrape-all`, {
      method: "POST",
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    const scrapedTypes = mockRunWatchlistScrape.mock.calls
      .map(([scraped]) => (scraped as WatchlistEntry).atsType)
      .sort();
    expect(scrapedTypes).toEqual([
      "ashby",
      "custom",
      "greenhouse",
      "icims",
      "lever",
      "workday",
    ]);
    expect(body.data.scraped).toBe(6);
  });
});
