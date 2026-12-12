import { createJob } from "@shared/testing/factories";
import type { Job } from "@shared/types";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { tabs } from "./constants";
import { TAB_FEED_STATUSES, useFilteredJobs } from "./useFilteredJobs";

const baseJob = createJob({
  id: "job-1",
  source: "linkedin",
  title: "Engineer",
  employer: "Acme",
  location: "London",
  jobDescription: "Desc",
  status: "ready",
});

describe("useFilteredJobs", () => {
  it("keeps processing jobs visible in the all jobs tab", () => {
    const jobs: Job[] = [
      { ...baseJob, id: "in-progress", status: "in_progress" },
      { ...baseJob, id: "processing", status: "processing" },
      {
        ...baseJob,
        id: "closed",
        status: "in_progress",
        closedAt: 1741996800,
      },
    ];

    const { result } = renderHook(() =>
      useFilteredJobs(
        jobs,
        "all",
        "all",
        {
          key: "score",
          direction: "desc",
        },
      ),
    );

    expect(result.current.map((job) => job.id)).toEqual([
      "in-progress",
      "processing",
    ]);
  });

  it("keeps processing jobs visible in the ready tab", () => {
    const jobs: Job[] = [
      { ...baseJob, id: "ready", status: "ready" },
      { ...baseJob, id: "processing", status: "processing" },
      { ...baseJob, id: "discovered", status: "discovered" },
    ];

    const { result } = renderHook(() =>
      useFilteredJobs(
        jobs,
        "ready",
        "all",
        {
          key: "score",
          direction: "desc",
        },
      ),
    );

    expect(result.current.map((job) => job.id)).toEqual(
      expect.arrayContaining(["ready", "processing"]),
    );
    expect(result.current).toHaveLength(2);
  });

  it("drops rows outside the tab and from other sources", () => {
    const jobs: Job[] = [
      { ...baseJob, id: "keep", status: "discovered" },
      { ...baseJob, id: "wrong-status", status: "applied" },
      {
        ...baseJob,
        id: "wrong-source",
        status: "discovered",
        source: "indeed",
      },
      { ...baseJob, id: "closed", status: "discovered", closedAt: 1741996800 },
    ];

    const { result } = renderHook(() =>
      useFilteredJobs(jobs, "discovered", "linkedin", {
        key: "score",
        direction: "desc",
      }),
    );

    expect(result.current.map((job) => job.id)).toEqual(["keep"]);
  });

  it("sorts by salary with highest first and missing salaries last", () => {
    const jobs: Job[] = [
      { ...baseJob, id: "max", salaryMinAmount: 120000 },
      { ...baseJob, id: "mid", salary: "GBP 65k" },
      { ...baseJob, id: "low", salaryMinAmount: 50000 },
      { ...baseJob, id: "none", salary: null, salaryMinAmount: null },
    ];

    const { result } = renderHook(() =>
      useFilteredJobs(
        jobs,
        "all",
        "all",
        {
          key: "salary",
          direction: "desc",
        },
      ),
    );

    expect(result.current.map((job) => job.id)).toEqual([
      "max",
      "mid",
      "low",
      "none",
    ]);
  });

  it("fetches exactly the statuses each tab shows (ready includes processing)", () => {
    for (const tab of tabs) {
      expect(TAB_FEED_STATUSES[tab.id]).toEqual(tab.statuses);
    }
    expect(tabs.find((tab) => tab.id === "ready")?.statuses).toEqual([
      "ready",
      "processing",
    ]);
  });
});
