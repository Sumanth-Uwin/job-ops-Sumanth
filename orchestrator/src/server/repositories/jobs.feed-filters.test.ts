import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobFeedQueryFilters } from "@shared/types";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Real migrations against a temp DATA_DIR so the SQL (incl. the salary user
// function and the date_posted fallback) runs on the production schema.
let tempDir: string;
let jobsRepo: typeof import("./jobs");
let dbModule: typeof import("../db/index");
const originalDataDir = process.env.DATA_DIR;
const ids: Record<string, string> = {};

const daysAgo = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString();
};

type Seed = {
  title?: string;
  employer?: string;
  location?: string | null;
  salary?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  sponsor?: number | null;
  datePosted?: string | null;
  discoveredAt?: string;
  status?: string;
};

const SEED: Record<string, Seed> = {
  confirmed: { sponsor: 99, salaryMin: 70000, salaryMax: 90000 },
  potential: { sponsor: 82, salary: "GBP 65k" },
  notFound: { sponsor: 45, salary: "GBP 55k - 58k" },
  unknown: { sponsor: null, salaryMax: 120000 },
  textOnlyBig: { salary: "$150,000 per year", status: "ready" },
  noSalary: { salary: null },
  wildcard: { title: "100% Remote_Engineer", employer: "Percent Co" },
  located: { location: "Reykjavik, Iceland" },
  postedRecent: {
    datePosted: daysAgo(1).slice(0, 10),
    discoveredAt: daysAgo(60),
  },
  postedOld: { datePosted: daysAgo(40), discoveredAt: daysAgo(0) },
  postedNullRecent: { datePosted: null, discoveredAt: daysAgo(2) },
  postedRelativeOld: { datePosted: "3 days ago", discoveredAt: daysAgo(45) },
};

async function names(filters?: JobFeedQueryFilters): Promise<string[]> {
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
  tempDir = await mkdtemp(join(tmpdir(), "job-ops-feed-filters-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  await import("../db/migrate");
  dbModule = await import("../db/index");
  jobsRepo = await import("./jobs");

  // Old discovery dates for everything unless overridden, so only the date
  // seeds can match the datePosted filter.
  const defaultDiscoveredAt = daysAgo(90);
  for (const [name, seed] of Object.entries(SEED)) {
    const job = await jobsRepo.createJob({
      source: "manual",
      title: seed.title ?? `Role ${name}`,
      employer: seed.employer ?? "Acme",
      jobUrl: `https://example.com/${name}`,
    });
    ids[name] = job.id;
    dbModule.db.$client
      .prepare(
        `UPDATE jobs SET location = ?, salary = ?, salary_min_amount = ?,
           salary_max_amount = ?, sponsor_match_score = ?, date_posted = ?,
           discovered_at = ?, status = ? WHERE id = ?`,
      )
      .run(
        seed.location ?? null,
        seed.salary ?? null,
        seed.salaryMin ?? null,
        seed.salaryMax ?? null,
        seed.sponsor ?? null,
        seed.datePosted ?? null,
        seed.discoveredAt ?? defaultDiscoveredAt,
        seed.status ?? "discovered",
        job.id,
      );
  }
});

afterAll(async () => {
  dbModule?.closeDb();
  process.env.DATA_DIR = originalDataDir;
  await rm(tempDir, { recursive: true, force: true });
});

describe("feed sponsor filter", () => {
  it("filters each sponsor category across all rows", async () => {
    expect(await names({ sponsor: "confirmed" })).toEqual(["confirmed"]);
    expect(await names({ sponsor: "potential" })).toEqual(["potential"]);
    expect(await names({ sponsor: "not_found" })).toEqual(["notFound"]);
    const unknown = await names({ sponsor: "unknown" });
    expect(unknown).toContain("unknown");
    expect(unknown).not.toContain("confirmed");
    expect(unknown).toHaveLength(Object.keys(SEED).length - 3);
  });

  it("is reflected in the open per-status counts", async () => {
    const counts = await jobsRepo.getOpenJobStatusCounts({
      sponsor: "confirmed",
    });
    expect(counts.discovered).toBe(1);
    expect(counts.ready).toBe(0);
  });
});

describe("feed salary filter", () => {
  it("matches structured amounts and free-text salaries", async () => {
    expect(await names({ salaryMin: 60000, salaryMax: 80000 })).toEqual([
      "confirmed",
      "potential",
    ]);
  });

  it("uses a single structured bound for both ends", async () => {
    expect(await names({ salaryMin: 100000 })).toEqual([
      "textOnlyBig",
      "unknown",
    ]);
  });

  it("applies an upper bound on the effective minimum", async () => {
    expect(await names({ salaryMax: 60000 })).toEqual(["notFound"]);
  });

  it("ignores non-positive bounds", async () => {
    expect(await names({ salaryMin: 0 })).toHaveLength(
      Object.keys(SEED).length,
    );
  });

  it("sorts by parsed salary with missing salaries last", async () => {
    const result = await jobsRepo.getFilteredJobListItems({
      sort: { key: "salary", direction: "desc" },
      page: 1,
      pageSize: 5,
    });
    const byId = Object.fromEntries(
      Object.entries(ids).map(([name, id]) => [id, name]),
    );
    expect(result.items.map((item) => byId[item.id])).toEqual([
      "textOnlyBig",
      "unknown",
      "confirmed",
      "potential",
      "notFound",
    ]);
  });
});

describe("feed quick search", () => {
  it("matches title, employer or location case-insensitively", async () => {
    expect(await names({ quickSearch: "reykjavik" })).toEqual(["located"]);
    expect(await names({ quickSearch: "percent co" })).toEqual(["wildcard"]);
    expect(await names({ quickSearch: "ROLE POTENTIAL" })).toEqual([
      "potential",
    ]);
  });

  it("treats LIKE wildcards literally", async () => {
    expect(await names({ quickSearch: "100%" })).toEqual(["wildcard"]);
    expect(await names({ quickSearch: "remote_eng" })).toEqual(["wildcard"]);
    expect(await names({ quickSearch: "%" })).toEqual(["wildcard"]);
    expect(await names({ quickSearch: "_" })).toEqual(["wildcard"]);
  });
});

describe("feed datePosted filter", () => {
  it("uses date_posted, falling back to discovery date when unparseable", async () => {
    expect(await names({ datePosted: "7d" })).toEqual([
      "postedNullRecent",
      "postedRecent",
    ]);
  });

  it("widens with the window", async () => {
    expect(await names({ datePosted: "30d" })).toEqual([
      "postedNullRecent",
      "postedRecent",
    ]);
  });
});
