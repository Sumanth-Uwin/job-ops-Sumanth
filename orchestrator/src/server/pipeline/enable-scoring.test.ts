import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:child_process", () => {
  const spawn = vi.fn(() => ({
    on: vi.fn().mockReturnThis(),
    unref: vi.fn(),
    stdout: { on: vi.fn() },
    stderr: { on: vi.fn() },
  }));
  return { spawn, default: { spawn } };
});

vi.mock("../repositories/saved-searches", () => ({
  listEnabledSavedSearches: vi.fn(async () => []),
}));
vi.mock("../repositories/search-matches", () => ({
  listMatchedJobIds: vi.fn(async () => new Set<string>()),
}));
vi.mock("../repositories/pipeline", () => ({
  createPipelineRun: vi.fn(async () => ({
    id: "run-scoring-1",
    startedAt: new Date().toISOString(),
    completedAt: null,
    status: "running",
    jobsDiscovered: 0,
    jobsProcessed: 0,
    errorMessage: null,
  })),
  reconcileOrphanedRuns: vi.fn(async () => 0),
  updatePipelineRun: vi.fn(async () => undefined),
}));

vi.mock("./steps", () => ({
  loadProfileStep: vi.fn(async () => ({})),
  discoverJobsStep: vi.fn(async () => ({
    discoveredJobs: [],
    sourceErrors: [],
  })),
  importJobsStep: vi.fn(async () => ({
    created: 3,
    skipped: 0,
    newJobIds: [],
  })),
  matchSavedSearchesStep: vi.fn(async () => ({ matchRows: 0 })),
  scoreJobsStep: vi.fn(async () => ({
    unprocessedJobs: [{ id: "job-1" }],
    scoredJobs: [],
  })),
  selectJobsStep: vi.fn(() => [{ id: "job-1" }]),
  processJobsStep: vi.fn(async () => ({ processedCount: 1 })),
  notifyPipelineWebhookStep: vi.fn(async () => undefined),
}));

describe.sequential("pipeline enableScoring toggle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stops after import and makes no scoring or tailoring calls when off", async () => {
    const pipeline = await import("./orchestrator");
    const steps = await import("./steps");

    const result = await pipeline.runPipeline({
      sources: [],
      enableScoring: false,
    });

    expect(result).toEqual({
      success: true,
      jobsDiscovered: 3,
      jobsProcessed: 0,
    });
    expect(vi.mocked(steps.importJobsStep)).toHaveBeenCalledOnce();
    expect(vi.mocked(steps.scoreJobsStep)).not.toHaveBeenCalled();
    expect(vi.mocked(steps.selectJobsStep)).not.toHaveBeenCalled();
    expect(vi.mocked(steps.processJobsStep)).not.toHaveBeenCalled();
    expect(vi.mocked(steps.notifyPipelineWebhookStep)).toHaveBeenCalledWith(
      "pipeline.completed",
      expect.objectContaining({ jobsScored: 0, jobsProcessed: 0 }),
    );
  });

  it("scores, selects and processes by default", async () => {
    const pipeline = await import("./orchestrator");
    const steps = await import("./steps");

    const result = await pipeline.runPipeline({ sources: [] });

    expect(result.success).toBe(true);
    expect(result.jobsProcessed).toBe(1);
    expect(vi.mocked(steps.scoreJobsStep)).toHaveBeenCalledOnce();
    expect(vi.mocked(steps.selectJobsStep)).toHaveBeenCalledOnce();
    expect(vi.mocked(steps.processJobsStep)).toHaveBeenCalledOnce();
  });
});
