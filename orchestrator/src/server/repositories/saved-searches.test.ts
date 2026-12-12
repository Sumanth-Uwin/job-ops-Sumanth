import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Runs the real repository queries against an in-memory SQLite database with
// the saved_searches and search_matches tables from the migrations.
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

import * as savedSearchesRepo from "./saved-searches";
import * as searchMatchesRepo from "./search-matches";

const { sqlite } = (await import("../db/index")) as unknown as {
  sqlite: Database.Database;
};

const INPUT = {
  name: "Toronto software",
  provinces: ["ON"],
  cities: ["Waterloo"],
  remoteOk: true,
  categories: ["Software"],
  keywords: ["typescript"],
  excludeWords: ["intern"],
  enabled: true,
};

describe("saved searches repository", () => {
  beforeEach(() => {
    sqlite.exec(
      "DELETE FROM search_matches; DELETE FROM saved_searches; DELETE FROM jobs;",
    );
  });

  it("creates a search and reads back JSON arrays and booleans", async () => {
    const created = await savedSearchesRepo.createSavedSearch(INPUT);

    expect(created).toMatchObject({
      name: "Toronto software",
      provinces: ["ON"],
      cities: ["Waterloo"],
      remoteOk: true,
      categories: ["Software"],
      keywords: ["typescript"],
      excludeWords: ["intern"],
      enabled: true,
    });
    expect(created.id).toBeTruthy();
    expect(await savedSearchesRepo.getSavedSearch(created.id)).toEqual(created);
  });

  it("updates only the fields given and bumps updatedAt", async () => {
    const created = await savedSearchesRepo.createSavedSearch(INPUT);

    const updated = await savedSearchesRepo.updateSavedSearch(created.id, {
      keywords: ["golang"],
      enabled: false,
    });

    expect(updated).toMatchObject({
      name: "Toronto software",
      keywords: ["golang"],
      enabled: false,
      provinces: ["ON"],
    });
    expect(updated!.updatedAt >= created.updatedAt).toBe(true);
  });

  it("returns null when updating or reading a missing search", async () => {
    expect(
      await savedSearchesRepo.updateSavedSearch("missing", { name: "x" }),
    ).toBeNull();
    expect(await savedSearchesRepo.getSavedSearch("missing")).toBeNull();
  });

  it("lists only enabled searches for matching", async () => {
    const on = await savedSearchesRepo.createSavedSearch(INPUT);
    const off = await savedSearchesRepo.createSavedSearch({
      ...INPUT,
      name: "Paused",
      enabled: false,
    });

    const enabled = await savedSearchesRepo.listEnabledSavedSearches();
    expect(enabled.map((s) => s.id)).toEqual([on.id]);
    expect(
      (await savedSearchesRepo.listSavedSearches()).map((s) => s.id).sort(),
    ).toEqual([on.id, off.id].sort());
  });

  it("deletes a search and its match rows", async () => {
    const search = await savedSearchesRepo.createSavedSearch(INPUT);
    sqlite
      .prepare("INSERT INTO jobs (id, job_url) VALUES ('job-1', 'https://x/1')")
      .run();
    await searchMatchesRepo.insertSearchMatches([
      { jobId: "job-1", savedSearchId: search.id },
    ]);

    expect(await savedSearchesRepo.deleteSavedSearch(search.id)).toBe(true);
    expect(await savedSearchesRepo.getSavedSearch(search.id)).toBeNull();
    const remaining = sqlite
      .prepare("SELECT COUNT(*) AS n FROM search_matches")
      .get() as { n: number };
    expect(remaining.n).toBe(0);
    expect(await savedSearchesRepo.deleteSavedSearch(search.id)).toBe(false);
  });
});
