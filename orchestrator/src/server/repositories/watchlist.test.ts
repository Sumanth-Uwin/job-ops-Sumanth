import { beforeEach, describe, expect, it, vi } from "vitest";

// Runs the real repository queries against an in-memory SQLite database that
// has the watchlist_entries columns from the migrations.
vi.mock("../db/index", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const schema = await import("../db/schema");
  const sqlite = new Database(":memory:");
  sqlite.exec(`
    CREATE TABLE watchlist_entries (
      id TEXT PRIMARY KEY,
      ats_type TEXT NOT NULL,
      company_name TEXT NOT NULL,
      career_url TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_scraped_at TEXT,
      last_job_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      next_scrape_at TEXT,
      interval_minutes INTEGER NOT NULL DEFAULT 720,
      content_hash TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  return { db: drizzle(sqlite, { schema }), schema, sqlite };
});

// Settings live in a plain map so syncWatchlistSettings can be checked without
// the settings table. targetsSeeded is preset so the seed file is not loaded.
const settingsStore = vi.hoisted(() => new Map<string, string | null>());
vi.mock("./settings", () => ({
  getSetting: vi.fn(async (key: string) => settingsStore.get(key) ?? null),
  setSetting: vi.fn(async (key: string, value: string | null) => {
    settingsStore.set(key, value);
  }),
}));

import type Database from "better-sqlite3";
import * as watchlistRepo from "./watchlist";

// The mocked module also exposes the raw connection for test setup.
const { sqlite } = (await import("../db/index")) as unknown as {
  sqlite: Database.Database;
};

const NOW = "2026-06-01T12:00:00.000Z";

function insert(
  id: string,
  opts: {
    enabled?: number;
    nextScrapeAt?: string | null;
    interval?: number;
    atsType?: string;
    careerUrl?: string;
  } = {},
) {
  sqlite
    .prepare(
      `INSERT INTO watchlist_entries
        (id, ats_type, company_name, career_url, enabled, next_scrape_at, interval_minutes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      opts.atsType ?? "greenhouse",
      `Company ${id}`,
      opts.careerUrl ?? "https://boards.greenhouse.io/x",
      opts.enabled ?? 1,
      opts.nextScrapeAt ?? null,
      opts.interval ?? 720,
    );
}

function nextScrapeAtOf(id: string): string | null {
  const row = sqlite
    .prepare("SELECT next_scrape_at AS n FROM watchlist_entries WHERE id = ?")
    .get(id) as { n: string | null };
  return row.n;
}

describe("listDueWatchlistEntries", () => {
  beforeEach(() => {
    sqlite.exec("DELETE FROM watchlist_entries");
  });

  it("selects enabled entries that are unset or due, and skips the rest", async () => {
    insert("unset", { nextScrapeAt: null });
    insert("past", { nextScrapeAt: "2026-06-01T11:00:00.000Z" });
    insert("exactly-now", { nextScrapeAt: NOW });
    insert("future", { nextScrapeAt: "2026-06-01T13:00:00.000Z" });
    insert("disabled-unset", { enabled: 0, nextScrapeAt: null });
    insert("disabled-past", {
      enabled: 0,
      nextScrapeAt: "2026-06-01T11:00:00.000Z",
    });

    const due = await watchlistRepo.listDueWatchlistEntries(NOW);

    expect(due.map((e) => e.id).sort()).toEqual([
      "exactly-now",
      "past",
      "unset",
    ]);
  });

  it("skips platforms the watchlist scraper cannot read", async () => {
    insert("greenhouse", { atsType: "greenhouse" });
    insert("workday", { atsType: "workday" });
    insert("icims", { atsType: "icims" });
    insert("lever", { atsType: "lever" });
    insert("ashby", { atsType: "ashby" });
    insert("custom", { atsType: "custom" });
    insert("phenom", { atsType: "phenom" });
    insert("successfactors", { atsType: "successfactors" });
    insert("avature", { atsType: "avature" });
    insert("talentbrew", { atsType: "talentbrew" });
    insert("unknown", { atsType: "unknown" });

    const due = await watchlistRepo.listDueWatchlistEntries(NOW);

    expect(due.map((e) => e.id).sort()).toEqual([
      "ashby",
      "custom",
      "greenhouse",
      "icims",
      "lever",
      "workday",
    ]);
  });

  it("maps the schedule columns onto the entry", async () => {
    insert("p", { nextScrapeAt: "2026-06-01T11:00:00.000Z", interval: 60 });

    const [entry] = await watchlistRepo.listDueWatchlistEntries(NOW);

    expect(entry.nextScrapeAt).toBe("2026-06-01T11:00:00.000Z");
    expect(entry.intervalMinutes).toBe(60);
  });

  it("returns an entry to the due list once its time has passed", async () => {
    insert("x", { nextScrapeAt: "2026-06-01T13:00:00.000Z" });
    expect(await watchlistRepo.listDueWatchlistEntries(NOW)).toHaveLength(0);
    expect(
      await watchlistRepo.listDueWatchlistEntries("2026-06-01T13:00:01.000Z"),
    ).toHaveLength(1);
  });
});

describe("schedule writes", () => {
  beforeEach(() => {
    sqlite.exec("DELETE FROM watchlist_entries");
  });

  it("setWatchlistInterval changes the stored interval", async () => {
    insert("y", { interval: 720 });
    await watchlistRepo.setWatchlistInterval("y", 60);
    const entry = await watchlistRepo.getWatchlistEntry("y");
    expect(entry?.intervalMinutes).toBe(60);
  });

  it("markScraped stores next_scrape_at only when one is given", async () => {
    insert("z", { nextScrapeAt: "2026-06-01T11:00:00.000Z" });

    await watchlistRepo.markScraped("z", 2);
    expect(nextScrapeAtOf("z")).toBe("2026-06-01T11:00:00.000Z");

    await watchlistRepo.markScraped(
      "z",
      0,
      "blocked",
      "2026-06-01T13:00:00.000Z",
    );
    expect(nextScrapeAtOf("z")).toBe("2026-06-01T13:00:00.000Z");
    const entry = await watchlistRepo.getWatchlistEntry("z");
    expect(entry?.lastError).toBe("blocked");
  });
});

describe("syncWatchlistSettings", () => {
  beforeEach(() => {
    sqlite.exec("DELETE FROM watchlist_entries");
    settingsStore.clear();
    settingsStore.set("targetsSeeded", "1");
  });

  it("writes the Avature and TalentBrew company lists from enabled entries", async () => {
    insert("bnc", {
      atsType: "avature",
      careerUrl: "https://emplois.bnc.ca/en_CA/careers",
    });
    insert("off", {
      atsType: "avature",
      enabled: 0,
      careerUrl: "https://off.avature.net/careers",
    });
    insert("tb", {
      atsType: "talentbrew",
      careerUrl: "https://jobs.example.com/",
    });

    await watchlistRepo.syncWatchlistSettings();

    expect(JSON.parse(settingsStore.get("avatureWatchlist") ?? "null")).toEqual(
      [
        {
          companyName: "Company bnc",
          careerUrl: "https://emplois.bnc.ca/en_CA/careers",
        },
      ],
    );
    expect(
      JSON.parse(settingsStore.get("talentbrewWatchlist") ?? "null"),
    ).toEqual([
      { companyName: "Company tb", careerUrl: "https://jobs.example.com/" },
    ]);
  });

  it("clears the Avature and TalentBrew lists when no entry is enabled", async () => {
    settingsStore.set("avatureWatchlist", "[]");
    settingsStore.set("talentbrewWatchlist", "[]");
    insert("g", { atsType: "greenhouse" });

    await watchlistRepo.syncWatchlistSettings();

    expect(settingsStore.get("avatureWatchlist")).toBeNull();
    expect(settingsStore.get("talentbrewWatchlist")).toBeNull();
  });
});
