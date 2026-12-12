import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CreateJobInput } from "@shared/types";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Runs the real migrations against a temp DATA_DIR so the repository writes to
// a jobs table with the production column set.
let tempDir: string;
let jobsRepo: typeof import("./jobs");
let dbModule: typeof import("../db/index");
const originalDataDir = process.env.DATA_DIR;

function storedValue(id: string): string | null {
  const row = dbModule.db.$client
    .prepare("SELECT experience_priority AS v FROM jobs WHERE id = ?")
    .get(id) as { v: string | null } | undefined;
  return row?.v ?? null;
}

function input(overrides: Partial<CreateJobInput>): CreateJobInput {
  return {
    source: "manual",
    title: "Software Engineer",
    employer: "Acme",
    jobUrl: `https://example.com/${Math.random()}`,
    ...overrides,
  } as CreateJobInput;
}

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "job-ops-exp-priority-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  await import("../db/migrate");
  dbModule = await import("../db/index");
  jobsRepo = await import("./jobs");
});

afterAll(async () => {
  dbModule?.closeDb();
  process.env.DATA_DIR = originalDataDir;
  await rm(tempDir, { recursive: true, force: true });
});

describe("jobs repository experience_priority", () => {
  it("stores the detected category on create", async () => {
    const job = await jobsRepo.createJob(input({ title: "Junior Developer" }));
    expect(storedValue(job.id)).toBe("entry_level");
  });

  it("stores unknown when nothing is detected", async () => {
    const job = await jobsRepo.createJob(
      input({ jobDescription: "Build great products." }),
    );
    expect(storedValue(job.id)).toBe("unknown");
  });

  it("populates rows created in bulk", async () => {
    const url = "https://example.com/bulk-1";
    await jobsRepo.createJobs([
      input({ jobUrl: url, jobDescription: "4-5 years of experience" }),
    ]);
    const job = await jobsRepo.getJobByUrl(url);
    expect(job && storedValue(job.id)).toBe("4_5_years");
  });

  it("recomputes when the description changes", async () => {
    const job = await jobsRepo.createJob(input({ title: "Engineer" }));
    expect(storedValue(job.id)).toBe("unknown");

    await jobsRepo.updateJob(job.id, {
      jobDescription: "3+ years required; 5+ years preferred.",
    });
    expect(storedValue(job.id)).toBe("3_plus_years");

    await jobsRepo.updateJob(job.id, { title: "Engineering Intern" });
    expect(storedValue(job.id)).toBe("entry_level");
  });

  it("leaves the value alone for unrelated updates", async () => {
    const job = await jobsRepo.createJob(input({ title: "Junior Developer" }));
    dbModule.db.$client
      .prepare(
        "UPDATE jobs SET experience_priority = '8_plus_years' WHERE id = ?",
      )
      .run(job.id);

    await jobsRepo.updateJob(job.id, { suitabilityScore: 70 });
    expect(storedValue(job.id)).toBe("8_plus_years");
  });

  it("keeps experience_priority and tailored columns across a re-migration", async () => {
    const job = await jobsRepo.createJob(input({ title: "Junior Developer" }));
    dbModule.db.$client
      .prepare(
        "UPDATE jobs SET tailored_projects = 'p', autofill_status = 'ready', cover_letter_path = 'c.pdf' WHERE id = ?",
      )
      .run(job.id);

    vi.resetModules();
    await import("../db/migrate");

    const row = dbModule.db.$client
      .prepare(
        "SELECT experience_priority, tailored_projects, autofill_status, cover_letter_path FROM jobs WHERE id = ?",
      )
      .get(job.id);
    expect(row).toEqual({
      experience_priority: "entry_level",
      tailored_projects: "p",
      autofill_status: "ready",
      cover_letter_path: "c.pdf",
    });
  });
});
