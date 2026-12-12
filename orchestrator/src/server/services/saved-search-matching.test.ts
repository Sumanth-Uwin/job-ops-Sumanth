import type Database from "better-sqlite3";
import type { SavedSearch } from "@shared/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@infra/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../db/index", async () => {
  const { default: BetterSqlite3 } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const schema = await import("../db/schema");
  const sqlite = new BetterSqlite3(":memory:");
  sqlite.exec(`
    CREATE TABLE jobs (
      id TEXT PRIMARY KEY,
      job_url TEXT NOT NULL,
      title TEXT NOT NULL,
      location TEXT,
      job_description TEXT,
      job_function TEXT,
      is_remote INTEGER
    );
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
      job_id TEXT NOT NULL,
      saved_search_id TEXT NOT NULL,
      matched_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (job_id, saved_search_id)
    );
  `);
  return { db: drizzle(sqlite, { schema }), schema, sqlite };
});

import * as savedSearchesRepo from "../repositories/saved-searches";
import * as searchMatchesRepo from "../repositories/search-matches";
import { rematchSavedSearch, tryRematchSavedSearch } from "./saved-search-matching";

const { sqlite } = (await import("../db/index")) as unknown as {
  sqlite: Database.Database;
};

function seedJob(id: string, title: string, location = "Toronto, ON") {
  sqlite
    .prepare(
      "INSERT INTO jobs (id, job_url, title, location) VALUES (?, ?, ?, ?)",
    )
    .run(id, `https://x/${id}`, title, location);
}

function matchesFor(searchId: string): string[] {
  return (
    sqlite
      .prepare(
        "SELECT job_id FROM search_matches WHERE saved_search_id = ? ORDER BY job_id",
      )
      .all(searchId) as { job_id: string }[]
  ).map((row) => row.job_id);
}

async function createSearch(
  overrides: Partial<SavedSearch> = {},
): Promise<SavedSearch> {
  return savedSearchesRepo.createSavedSearch({
    name: "Engineers",
    provinces: [],
    cities: [],
    remoteOk: false,
    categories: [],
    keywords: ["engineer"],
    excludeWords: [],
    enabled: true,
    ...overrides,
  });
}

describe("saved search re-matching", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sqlite.exec(
      "DELETE FROM search_matches; DELETE FROM saved_searches; DELETE FROM jobs;",
    );
  });

  it("backfills matches for jobs that already exist", async () => {
    seedJob("j1", "Software Engineer");
    seedJob("j2", "Product Designer");
    seedJob("j3", "Data Engineer");
    const search = await createSearch();

    expect(await rematchSavedSearch(search)).toBe(2);
    expect(matchesFor(search.id)).toEqual(["j1", "j3"]);
    expect([...(await searchMatchesRepo.listMatchedJobIds())].sort()).toEqual([
      "j1",
      "j3",
    ]);
  });

  it("replaces stale matches after the criteria change", async () => {
    seedJob("j1", "Software Engineer");
    seedJob("j2", "Product Designer");
    const search = await createSearch();
    await rematchSavedSearch(search);
    expect(matchesFor(search.id)).toEqual(["j1"]);

    const updated = await savedSearchesRepo.updateSavedSearch(search.id, {
      keywords: ["designer"],
    });
    await rematchSavedSearch(updated as SavedSearch);

    expect(matchesFor(search.id)).toEqual(["j2"]);
  });

  it("leaves other searches' matches untouched", async () => {
    seedJob("j1", "Software Engineer");
    const a = await createSearch({ name: "A" });
    const b = await createSearch({ name: "B" });
    await rematchSavedSearch(a);
    await rematchSavedSearch(b);

    await savedSearchesRepo.updateSavedSearch(a.id, { keywords: ["nurse"] });
    await rematchSavedSearch(
      (await savedSearchesRepo.getSavedSearch(a.id)) as SavedSearch,
    );

    expect(matchesFor(a.id)).toEqual([]);
    expect(matchesFor(b.id)).toEqual(["j1"]);
  });

  it("pages through more jobs than one page holds", async () => {
    const insert = sqlite.prepare(
      "INSERT INTO jobs (id, job_url, title) VALUES (?, ?, ?)",
    );
    sqlite.transaction(() => {
      for (let i = 0; i < 1203; i += 1) {
        const id = `j${String(i).padStart(5, "0")}`;
        insert.run(id, `https://x/${id}`, i % 2 === 0 ? "Engineer" : "Chef");
      }
    })();
    const search = await createSearch();

    expect(await rematchSavedSearch(search)).toBe(602);
  });

  it("writes nothing for a search deleted before the matches are saved", async () => {
    seedJob("j1", "Software Engineer");
    const search = await createSearch();
    await savedSearchesRepo.deleteSavedSearch(search.id);

    expect(await rematchSavedSearch(search)).toBe(0);
    expect(matchesFor(search.id)).toEqual([]);
  });

  it("deleting a search removes its matches", async () => {
    seedJob("j1", "Software Engineer");
    const search = await createSearch();
    await rematchSavedSearch(search);

    await savedSearchesRepo.deleteSavedSearch(search.id);

    expect(matchesFor(search.id)).toEqual([]);
  });

  it("tryRematchSavedSearch logs and returns null instead of throwing", async () => {
    const spy = vi
      .spyOn(searchMatchesRepo, "listMatchableJobsPage")
      .mockRejectedValueOnce(new Error("boom"));
    const search = await createSearch();

    expect(await tryRematchSavedSearch(search)).toBeNull();
    spy.mockRestore();
  });
});
