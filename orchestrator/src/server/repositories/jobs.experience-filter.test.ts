import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobFeedFilters } from "@shared/types";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Runs the real migrations against a temp DATA_DIR so the filter is exercised
// against the production experience_priority column.
let tempDir: string;
let jobsRepo: typeof import("./jobs");
let dbModule: typeof import("../db/index");
const originalDataDir = process.env.DATA_DIR;

// Seeded rows keyed by a readable name -> stored experience_priority.
const SEED: Record<string, string | null> = {
  entry: "entry_level",
  oneTwo: "1_2_years",
  threePlus: "3_plus_years",
  eightPlus: "8_plus_years",
  unknown: "unknown",
  uncomputed: null,
};
const ids: Record<string, string> = {};

async function listNames(filters?: JobFeedFilters): Promise<string[]> {
  const result = await jobsRepo.getFilteredJobListItems({
    filters,
    page: 1,
    pageSize: 100,
  });
  expect(result.filtered).toBe(result.items.length);
  const byId = Object.fromEntries(
    Object.entries(ids).map(([name, id]) => [id, name]),
  );
  return result.items.map((item) => byId[item.id]).sort();
}

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "job-ops-exp-filter-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  await import("../db/migrate");
  dbModule = await import("../db/index");
  jobsRepo = await import("./jobs");

  for (const [name, value] of Object.entries(SEED)) {
    const job = await jobsRepo.createJob({
      source: name === "eightPlus" ? "linkedin" : "manual",
      title: `Role ${name}`,
      employer: "Acme",
      jobUrl: `https://example.com/${name}`,
    });
    ids[name] = job.id;
    dbModule.db.$client
      .prepare("UPDATE jobs SET experience_priority = ? WHERE id = ?")
      .run(value, job.id);
  }
});

afterAll(async () => {
  dbModule?.closeDb();
  process.env.DATA_DIR = originalDataDir;
  await rm(tempDir, { recursive: true, force: true });
});

describe("getFilteredJobListItems experience filter", () => {
  const all = Object.keys(SEED).sort();

  it("exposes experiencePriority on list items and full jobs", async () => {
    const result = await jobsRepo.getFilteredJobListItems({
      page: 1,
      pageSize: 100,
    });
    const entry = result.items.find((item) => item.id === ids.entry);
    const uncomputed = result.items.find((item) => item.id === ids.uncomputed);
    expect(entry?.experiencePriority).toBe("entry_level");
    expect(uncomputed?.experiencePriority).toBeNull();

    const full = await jobsRepo.getJobById(ids.threePlus);
    expect(full?.experiencePriority).toBe("3_plus_years");
  });

  it("filters by a single value, including unknown by default", async () => {
    expect(await listNames({ experiencePriorities: ["entry_level"] })).toEqual([
      "entry",
      "uncomputed",
      "unknown",
    ]);
  });

  it("filters by several values and excludes unknown when asked", async () => {
    expect(
      await listNames({
        experiencePriorities: ["entry_level", "1_2_years", "1_2_years"],
        includeUnknownExperience: false,
      }),
    ).toEqual(["entry", "oneTwo"]);
  });

  it("includes NULL and 'unknown' rows when includeUnknownExperience is true", async () => {
    expect(
      await listNames({
        experiencePriorities: ["8_plus_years"],
        includeUnknownExperience: true,
      }),
    ).toEqual(["eightPlus", "uncomputed", "unknown"]);
  });

  it("applies no experience condition for an empty list", async () => {
    expect(await listNames({ experiencePriorities: [] })).toEqual(all);
    expect(
      await listNames({
        experiencePriorities: [],
        includeUnknownExperience: false,
      }),
    ).toEqual(all);
  });

  it("combines with other filters and keeps total unfiltered", async () => {
    expect(
      await listNames({
        sources: ["manual"],
        experiencePriorities: ["8_plus_years", "3_plus_years"],
        includeUnknownExperience: false,
      }),
    ).toEqual(["threePlus"]);

    const result = await jobsRepo.getFilteredJobListItems({
      filters: { search: "Role e", experiencePriorities: ["8_plus_years"] },
      page: 1,
      pageSize: 100,
    });
    expect(result.items.map((item) => item.id)).toEqual([ids.eightPlus]);
    expect(result.filtered).toBe(1);
    expect(result.total).toBe(all.length);
  });
});
