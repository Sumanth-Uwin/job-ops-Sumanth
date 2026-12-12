import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db/index", async () => {
  const { default: BetterSqlite3 } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const schema = await import("../db/schema");
  const sqlite = new BetterSqlite3(":memory:");
  sqlite.exec(`
    CREATE TABLE jobs (id TEXT PRIMARY KEY, job_url TEXT NOT NULL);
    CREATE TABLE saved_searches (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provinces TEXT NOT NULL DEFAULT '[]',
      cities TEXT NOT NULL DEFAULT '[]',
      remote_ok INTEGER NOT NULL DEFAULT 0,
      categories TEXT NOT NULL DEFAULT '[]',
      keywords TEXT NOT NULL DEFAULT '[]',
      exclude_words TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE search_matches (
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      saved_search_id TEXT NOT NULL REFERENCES saved_searches(id) ON DELETE CASCADE,
      matched_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (job_id, saved_search_id)
    );
  `);
  return { db: drizzle(sqlite, { schema }), schema, sqlite };
});

import * as jobsRepo from "./jobs";
import * as searchMatchesRepo from "./search-matches";

const { sqlite } = (await import("../db/index")) as unknown as {
  sqlite: Database.Database;
};

function seedSearch(id: string, enabled: number) {
  sqlite
    .prepare("INSERT INTO saved_searches (id, name, enabled) VALUES (?, ?, ?)")
    .run(id, `Search ${id}`, enabled);
}

function seedJobs(ids: string[]) {
  const insert = sqlite.prepare("INSERT INTO jobs (id, job_url) VALUES (?, ?)");
  for (const id of ids) insert.run(id, `https://x/${id}`);
}

describe("search matches repository", () => {
  beforeEach(() => {
    sqlite.exec(
      "DELETE FROM search_matches; DELETE FROM saved_searches; DELETE FROM jobs;",
    );
  });

  it("writes match rows and ignores duplicates", async () => {
    seedSearch("s1", 1);
    seedJobs(["j1", "j2"]);
    const rows = [
      { jobId: "j1", savedSearchId: "s1" },
      { jobId: "j2", savedSearchId: "s1" },
    ];

    expect(await searchMatchesRepo.insertSearchMatches(rows)).toBe(2);
    expect(await searchMatchesRepo.insertSearchMatches(rows)).toBe(0);
    const count = sqlite
      .prepare("SELECT COUNT(*) AS n FROM search_matches")
      .get() as { n: number };
    expect(count.n).toBe(2);
  });

  it("returns zero for an empty batch", async () => {
    expect(await searchMatchesRepo.insertSearchMatches([])).toBe(0);
  });

  it("lists matched job ids only for enabled searches", async () => {
    seedSearch("on", 1);
    seedSearch("off", 0);
    seedJobs(["j1", "j2", "j3"]);
    await searchMatchesRepo.insertSearchMatches([
      { jobId: "j1", savedSearchId: "on" },
      { jobId: "j2", savedSearchId: "off" },
      { jobId: "j3", savedSearchId: "on" },
    ]);

    const matched = await searchMatchesRepo.listMatchedJobIds();
    expect([...matched].sort()).toEqual(["j1", "j3"]);
  });

  it("returns an empty set when nothing matched", async () => {
    expect((await searchMatchesRepo.listMatchedJobIds()).size).toBe(0);
  });

  it("maps job urls to ids and loads jobs by id", async () => {
    sqlite
      .prepare("INSERT INTO jobs (id, job_url) VALUES ('j1', 'https://x/1')")
      .run();

    const ids = await jobsRepo.getJobIdsByUrls([
      "https://x/1",
      "https://x/unknown",
    ]);
    expect(ids.get("https://x/1")).toBe("j1");
    expect(ids.has("https://x/unknown")).toBe(false);
  });
});
