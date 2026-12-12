import { beforeEach, describe, expect, it, vi } from "vitest";

const scoreAll = vi.hoisted(() => ({ running: false }));

vi.mock("node:child_process", () => {
  const spawn = vi.fn(() => ({ on: vi.fn().mockReturnThis(), unref: vi.fn() }));
  return { spawn, default: { spawn } };
});

vi.mock("../services/score-all-runner", () => ({
  isScoreAllRunning: vi.fn(() => scoreAll.running),
}));

vi.mock("../repositories/saved-searches", () => ({
  listEnabledSavedSearches: vi.fn(async () => []),
}));
vi.mock("../repositories/search-matches", () => ({
  listMatchedJobIds: vi.fn(async () => new Set<string>()),
}));

vi.mock("../repositories/pipeline", () => ({
  createPipelineRun: vi.fn(async () => ({
    id: "run-lock-1",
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
  discoverJobsStep: vi.fn(async () => ({ discoveredJobs: [], sourceErrors: [] })),
  importJobsStep: vi.fn(async () => ({ created: 0, skipped: 0, newJobIds: [] })),
  matchSavedSearchesStep: vi.fn(async () => ({ matchRows: 0 })),
  scoreJobsStep: vi.fn(async () => ({ unprocessedJobs: [], scoredJobs: [] })),
  selectJobsStep: vi.fn(() => []),
  processJobsStep: vi.fn(async () => ({ processedCount: 0 })),
  notifyPipelineWebhookStep: vi.fn(async () => undefined),
}));

describe.sequential("pipeline lock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    scoreAll.running = false;
  });

  it("releases the lock when creating the run row fails", async () => {
    const pipeline = await import("./orchestrator");
    const pipelineRepo = await import("../repositories/pipeline");
    const steps = await import("./steps");
    vi.mocked(pipelineRepo.createPipelineRun).mockRejectedValueOnce(
      new Error("database is locked"),
    );

    const result = await pipeline.runPipeline({ sources: [] });

    expect(result).toMatchObject({
      success: false,
      error: "database is locked",
    });
    expect(result.busy).toBeUndefined();
    expect(pipeline.getPipelineStatus().isRunning).toBe(false);
    expect(steps.loadProfileStep).not.toHaveBeenCalled();
    // Orphan reconciliation ran lazily before the first run.
    expect(pipelineRepo.reconcileOrphanedRuns).toHaveBeenCalledTimes(1);
    expect(pipelineRepo.reconcileOrphanedRuns).toHaveBeenCalledWith(
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    );

    // The next run is not refused as "already running".
    const next = await pipeline.runPipeline({ sources: [] });
    expect(next.success).toBe(true);
    expect(pipelineRepo.reconcileOrphanedRuns).toHaveBeenCalledTimes(1);
    expect(pipeline.getPipelineStatus().isRunning).toBe(false);
  });

  it("releases the lock when recording the outcome throws", async () => {
    const pipeline = await import("./orchestrator");
    const pipelineRepo = await import("../repositories/pipeline");
    vi.mocked(pipelineRepo.updatePipelineRun).mockRejectedValue(
      new Error("disk full"),
    );

    const result = await pipeline.runPipeline({ sources: [] });

    expect(result.success).toBe(false);
    expect(pipeline.getPipelineStatus().isRunning).toBe(false);
    vi.mocked(pipelineRepo.updatePipelineRun).mockResolvedValue(undefined);
  });

  it("refuses a second concurrent run with a busy result", async () => {
    const pipeline = await import("./orchestrator");
    const steps = await import("./steps");
    let release: () => void = () => {};
    vi.mocked(steps.loadProfileStep).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({});
        }),
    );

    const first = pipeline.runPipeline({ sources: [] });
    const second = await pipeline.runPipeline({ sources: [] });

    expect(second).toMatchObject({
      success: false,
      busy: "pipeline",
      error: pipeline.PIPELINE_ALREADY_RUNNING_MESSAGE,
    });
    await vi.waitFor(() => expect(steps.loadProfileStep).toHaveBeenCalled());
    release();
    expect((await first).success).toBe(true);
  });

  it("refuses to start while score-all is running (any entry point)", async () => {
    const pipeline = await import("./orchestrator");
    const pipelineRepo = await import("../repositories/pipeline");
    scoreAll.running = true;

    // Called with no config, exactly like the webhook route does.
    const result = await pipeline.runPipeline();

    expect(result).toEqual({
      success: false,
      jobsDiscovered: 0,
      jobsProcessed: 0,
      error: pipeline.SCORE_ALL_BUSY_MESSAGE,
      busy: "score_all",
    });
    expect(pipelineRepo.createPipelineRun).not.toHaveBeenCalled();
    expect(pipeline.getPipelineStatus().isRunning).toBe(false);
  });

  it("holds the shared lock that score-all checks while running", async () => {
    const pipeline = await import("./orchestrator");
    const runState = await import("./run-state");
    const steps = await import("./steps");
    let release: () => void = () => {};
    vi.mocked(steps.loadProfileStep).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({});
        }),
    );

    const run = pipeline.runPipeline({ sources: [] });
    expect(runState.isPipelineLockHeld()).toBe(true);
    await vi.waitFor(() => expect(steps.loadProfileStep).toHaveBeenCalled());
    release();
    await run;
    expect(runState.isPipelineLockHeld()).toBe(false);
  });

  it("reconciles orphaned runs before the first run, once per process", async () => {
    const pipeline = await import("./orchestrator");
    const pipelineRepo = await import("../repositories/pipeline");

    await pipeline.ensureOrphanedRunsReconciled();
    await pipeline.runPipeline({ sources: [] });

    // Earlier tests in this file already triggered it; it never repeats.
    expect(pipelineRepo.reconcileOrphanedRuns).not.toHaveBeenCalled();
  });
});
