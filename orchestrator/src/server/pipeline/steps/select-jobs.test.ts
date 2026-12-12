import type { PipelineConfig } from "@shared/types";
import { describe, expect, it } from "vitest";
import { selectJobsStep } from "./select-jobs";

const baseConfig: PipelineConfig = {
  topN: 2,
  minSuitabilityScore: 50,
  sources: ["linkedin"],
  outputDir: "./tmp",
  enableCrawling: true,
  enableScoring: true,
  enableImporting: true,
  enableAutoTailoring: true,
};

describe("selectJobsStep", () => {
  it("filters by min score, sorts descending, and limits topN", () => {
    const jobs = [
      { id: "a", suitabilityScore: 90, suitabilityReason: "high" },
      { id: "b", suitabilityScore: 45, suitabilityReason: "low" },
      { id: "c", suitabilityScore: 80, suitabilityReason: "med" },
      { id: "d", suitabilityScore: 70, suitabilityReason: "ok" },
    ] as any;

    const selected = selectJobsStep({
      scoredJobs: jobs,
      mergedConfig: baseConfig,
    });

    expect(selected.map((job) => job.id)).toEqual(["a", "c"]);
  });

  describe("saved search filtering", () => {
    const scored = [
      { id: "a", suitabilityScore: 90, suitabilityReason: "high" },
      { id: "b", suitabilityScore: 85, suitabilityReason: "high" },
      { id: "c", suitabilityScore: 80, suitabilityReason: "med" },
    ] as any;

    it("keeps only jobs matched by a saved search when one is given", () => {
      const selected = selectJobsStep({
        scoredJobs: scored,
        mergedConfig: { ...baseConfig, topN: 10 },
        matchedJobIds: new Set(["b", "c"]),
      });

      expect(selected.map((job) => job.id)).toEqual(["b", "c"]);
    });

    it("selects nothing when no scored job is matched", () => {
      const selected = selectJobsStep({
        scoredJobs: scored,
        mergedConfig: baseConfig,
        matchedJobIds: new Set(["z"]),
      });

      expect(selected).toEqual([]);
    });

    it("applies no saved search filter when matchedJobIds is null", () => {
      const selected = selectJobsStep({
        scoredJobs: scored,
        mergedConfig: { ...baseConfig, topN: 10, minSuitabilityScore: 50 },
        matchedJobIds: null,
      });

      expect(selected.map((job) => job.id)).toEqual(["a", "b", "c"]);
    });

    it("still applies the score threshold and topN after the match filter", () => {
      const selected = selectJobsStep({
        scoredJobs: scored,
        mergedConfig: { ...baseConfig, topN: 1 },
        matchedJobIds: new Set(["a", "b", "c"]),
      });

      expect(selected.map((job) => job.id)).toEqual(["a"]);
    });
  });
});
