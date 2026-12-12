import { createAppSettings, createJob } from "@shared/testing/factories.js";
import { describe, expect, it } from "vitest";
import {
  getEnabledSources,
  getJobCounts,
  getTabCountsFromStatusCounts,
  salaryFilterToFeedBounds,
} from "./utils";

describe("orchestrator utils", () => {
  it("enables adzuna only when both app id and key are configured", () => {
    const withCreds = createAppSettings({
      adzunaAppId: "app-id",
      adzunaAppKeyHint: "key-",
    });
    const withoutKey = createAppSettings({
      adzunaAppId: "app-id",
      adzunaAppKeyHint: null,
    });

    expect(getEnabledSources(withCreds)).toContain("adzuna");
    expect(getEnabledSources(withoutKey)).not.toContain("adzuna");
  });

  it("enables startupjobs without credentials", () => {
    expect(getEnabledSources(createAppSettings())).toContain("startupjobs");
  });

  it("enables workingnomads without credentials", () => {
    expect(getEnabledSources(createAppSettings())).toContain("workingnomads");
  });

  it("counts processing jobs in ready and discovered tabs", () => {
    const jobs = [
      createJob({ id: "ready", status: "ready", closedAt: null }),
      createJob({ id: "processing", status: "processing", closedAt: null }),
      createJob({ id: "discovered", status: "discovered", closedAt: null }),
      createJob({ id: "applied", status: "applied", closedAt: null }),
    ];

    expect(getJobCounts(jobs)).toEqual({
      ready: 2,
      discovered: 2,
      applied: 1,
      all: 4,
    });
  });
});

describe("getTabCountsFromStatusCounts", () => {
  it("maps server open status counts to feed tab badges", () => {
    expect(
      getTabCountsFromStatusCounts({
        discovered: 78,
        processing: 2,
        ready: 5,
        applied: 3,
        in_progress: 1,
        skipped: 4,
        expired: 0,
      }),
    ).toEqual({ ready: 7, discovered: 80, applied: 3, all: 93 });
  });
});

describe("salaryFilterToFeedBounds", () => {
  it("sends only the bound the mode uses", () => {
    expect(
      salaryFilterToFeedBounds({ mode: "at_least", min: 60000, max: 90000 }),
    ).toEqual({ salaryMin: 60000 });
    expect(
      salaryFilterToFeedBounds({ mode: "at_most", min: 60000, max: 90000 }),
    ).toEqual({ salaryMax: 90000 });
    expect(
      salaryFilterToFeedBounds({ mode: "between", min: 60000, max: 90000 }),
    ).toEqual({ salaryMin: 60000, salaryMax: 90000 });
  });

  it("treats empty or non-positive values as no bound", () => {
    expect(
      salaryFilterToFeedBounds({ mode: "between", min: null, max: 0 }),
    ).toEqual({ salaryMin: undefined, salaryMax: undefined });
  });
});
