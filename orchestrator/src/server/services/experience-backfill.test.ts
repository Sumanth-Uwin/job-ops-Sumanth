import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { backfillExperiencePriority } from "./experience-backfill";

describe("backfillExperiencePriority", () => {
  let sqlite: Database.Database;

  const insert = (
    id: string,
    title: string,
    description: string | null,
    stored: string | null = null,
  ) =>
    sqlite
      .prepare(
        "INSERT INTO jobs (id, title, job_description, experience_priority) VALUES (?, ?, ?, ?)",
      )
      .run(id, title, description, stored);

  const storedValue = (id: string) =>
    (
      sqlite
        .prepare("SELECT experience_priority AS v FROM jobs WHERE id = ?")
        .get(id) as { v: string | null }
    ).v;

  beforeEach(() => {
    sqlite = new Database(":memory:");
    sqlite.exec(`CREATE TABLE jobs (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      job_description TEXT,
      job_level TEXT,
      experience_priority TEXT
    )`);
  });

  it("computes values for NULL rows across several batches", () => {
    insert("a", "Junior Developer", null);
    insert("b", "Engineer", "3+ years required, 5+ preferred years");
    insert("c", "Engineer", "Build things.");
    insert("d", "Engineer", "8+ years of experience");
    insert("e", "Graduate Program Analyst", null);

    const result = backfillExperiencePriority(sqlite, { batchSize: 2 });

    expect(result.updated).toBe(5);
    expect(result.counts).toEqual({
      entry_level: 2,
      "3_plus_years": 1,
      "8_plus_years": 1,
      unknown: 1,
    });
    expect(storedValue("a")).toBe("entry_level");
    expect(storedValue("b")).toBe("3_plus_years");
    expect(storedValue("c")).toBe("unknown");
  });

  it("never touches rows that already have a value", () => {
    insert("set", "Junior Developer", null, "8_plus_years");
    insert("unknown", "Junior Developer", null, "unknown");
    insert("pending", "Junior Developer", null);

    const result = backfillExperiencePriority(sqlite);

    expect(result.updated).toBe(1);
    expect(storedValue("set")).toBe("8_plus_years");
    expect(storedValue("unknown")).toBe("unknown");
    expect(storedValue("pending")).toBe("entry_level");
  });

  it("is idempotent", () => {
    insert("a", "Junior Developer", null);
    backfillExperiencePriority(sqlite);

    expect(backfillExperiencePriority(sqlite)).toEqual({
      updated: 0,
      counts: {},
    });
  });
});
