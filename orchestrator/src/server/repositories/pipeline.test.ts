import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db/index", async () => {
  const { default: BetterSqlite3 } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const schema = await import("../db/schema");
  const sqlite = new BetterSqlite3(":memory:");
  sqlite.exec(`
    CREATE TABLE pipeline_runs (
      id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      status TEXT NOT NULL DEFAULT 'running',
      jobs_discovered INTEGER NOT NULL DEFAULT 0,
      jobs_processed INTEGER NOT NULL DEFAULT 0,
      error_message TEXT
    );
  `);
  return { db: drizzle(sqlite, { schema }), schema, sqlite };
});

import * as pipelineRepo from "./pipeline";

const { sqlite } = (await import("../db/index")) as unknown as {
  sqlite: Database.Database;
};

function seedRun(id: string, status: string, startedAt: string) {
  sqlite
    .prepare(
      "INSERT INTO pipeline_runs (id, status, started_at) VALUES (?, ?, ?)",
    )
    .run(id, status, startedAt);
}

function getRun(id: string) {
  return sqlite
    .prepare(
      "SELECT status, completed_at, error_message FROM pipeline_runs WHERE id = ?",
    )
    .get(id) as {
    status: string;
    completed_at: string | null;
    error_message: string | null;
  };
}

describe("reconcileOrphanedRuns", () => {
  beforeEach(() => {
    sqlite.exec("DELETE FROM pipeline_runs;");
  });

  it("marks runs left running before the cutoff as failed", async () => {
    seedRun("orphan", "running", "2026-01-01T00:00:00.000Z");
    seedRun("done", "completed", "2026-01-01T00:00:00.000Z");
    seedRun("current", "running", "2026-02-01T00:00:00.000Z");

    const count = await pipelineRepo.reconcileOrphanedRuns(
      "2026-01-15T00:00:00.000Z",
    );

    expect(count).toBe(1);
    expect(getRun("orphan")).toMatchObject({
      status: "failed",
      error_message: pipelineRepo.ORPHANED_RUN_MESSAGE,
    });
    expect(getRun("orphan").completed_at).not.toBeNull();
    expect(getRun("done").status).toBe("completed");
    expect(getRun("current").status).toBe("running");
  });

  it("is a no-op when nothing is orphaned", async () => {
    seedRun("done", "failed", "2026-01-01T00:00:00.000Z");
    expect(
      await pipelineRepo.reconcileOrphanedRuns("2026-01-15T00:00:00.000Z"),
    ).toBe(0);
  });
});
