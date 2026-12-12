import { createJob } from "@shared/testing/factories";
import type { Job } from "@shared/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetExperiencePrioritiesForTests } from "@server/pipeline/experience-priorities";
import {
  releasePipelineLock,
  tryAcquirePipelineLock,
} from "@server/pipeline/run-state";
import {
  cancelScoreAll,
  countEligibleJobs,
  getScoreAllStatus,
  isScoreAllRunning,
  resetScoreAllStateForTests,
  startScoreAll,
  waitForScoreAllIdle,
} from "./score-all-runner";

vi.mock("@infra/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@server/repositories/jobs", () => ({
  getUnscoredDiscoveredJobs: vi.fn(),
  getJobById: vi.fn(),
  updateJob: vi.fn(),
}));

vi.mock("@server/repositories/settings", () => ({
  getSetting: vi.fn(),
}));

vi.mock("@server/services/scorer", () => ({
  scoreJobSuitability: vi.fn(),
}));

vi.mock("@server/services/heuristic-scorer", () => ({
  scoreJobHeuristic: vi.fn(),
}));

vi.mock("@server/services/job-scoring", () => ({
  resolveJobScoringEnhancements: vi.fn(),
}));

vi.mock("@server/services/settings", () => ({
  getEffectiveSettings: vi.fn(),
}));

vi.mock("@server/pipeline/steps/load-profile", () => ({
  loadProfileStep: vi.fn(),
}));

vi.mock("@server/pipeline/progress", () => ({
  updateProgress: vi.fn(),
  progressHelpers: { scoringJob: vi.fn(), scoringComplete: vi.fn() },
}));

const enhancements = {
  sponsorMatchScore: 12,
  sponsorMatchNames: undefined,
  recommendedResumeId: "resume-1",
  recommendedResumeName: "Main",
  recommendedResumeScore: 70,
  resumeMatches: [],
};

function makeJobs(count: number): Job[] {
  return Array.from({ length: count }, (_, i) =>
    createJob({
      id: `job-${i}`,
      title: `Engineer ${i}`,
      status: "discovered",
      suitabilityScore: null,
      suitabilityReason: null,
    }),
  );
}

function unavailable(reason: string): Error {
  return Object.assign(new Error(`LLM down (${reason})`), {
    name: "ScoringUnavailableError",
    reason,
  });
}

describe("score-all runner", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    resetScoreAllStateForTests();
    resetExperiencePrioritiesForTests();
    releasePipelineLock();
    const jobsRepo = await import("@server/repositories/jobs");
    const settingsRepo = await import("@server/repositories/settings");
    const jobScoring = await import("@server/services/job-scoring");
    const settings = await import("@server/services/settings");
    const loadProfile = await import("@server/pipeline/steps/load-profile");

    vi.mocked(jobsRepo.getUnscoredDiscoveredJobs).mockResolvedValue(
      makeJobs(3),
    );
    vi.mocked(jobsRepo.updateJob).mockResolvedValue(null);
    vi.mocked(jobsRepo.getJobById).mockImplementation(async (id) =>
      createJob({ id, status: "discovered" }),
    );
    vi.mocked(settingsRepo.getSetting).mockResolvedValue(null);
    vi.mocked(jobScoring.resolveJobScoringEnhancements).mockResolvedValue(
      enhancements,
    );
    vi.mocked(settings.getEffectiveSettings).mockResolvedValue({
      penalizeMissingSalary: { value: true },
      missingSalaryPenalty: { value: 7 },
    } as never);
    vi.mocked(loadProfile.loadProfileStep).mockResolvedValue({
      basics: { label: "Engineer" },
    });
  });

  it("counts eligible jobs", async () => {
    expect(await countEligibleJobs()).toBe(3);
  });

  it("caps selection by limit (default 100, max 500)", async () => {
    const jobsRepo = await import("@server/repositories/jobs");
    const heuristic = await import("@server/services/heuristic-scorer");
    vi.mocked(heuristic.scoreJobHeuristic).mockReturnValue({
      score: 50,
      reason: "ok",
    });

    await startScoreAll({ mode: "heuristic" });
    await waitForScoreAllIdle();
    await startScoreAll({ mode: "heuristic", limit: 9999 });
    await waitForScoreAllIdle();

    expect(jobsRepo.getUnscoredDiscoveredJobs).toHaveBeenNthCalledWith(1, 100);
    expect(jobsRepo.getUnscoredDiscoveredJobs).toHaveBeenNthCalledWith(2, 500);
  });

  it("heuristic mode scores with settings-derived options and persists", async () => {
    const jobsRepo = await import("@server/repositories/jobs");
    const settingsRepo = await import("@server/repositories/settings");
    const heuristic = await import("@server/services/heuristic-scorer");
    const scorer = await import("@server/services/scorer");
    const jobScoring = await import("@server/services/job-scoring");
    vi.mocked(settingsRepo.getSetting).mockResolvedValue("60");
    vi.mocked(heuristic.scoreJobHeuristic)
      .mockReturnValueOnce({ score: 80, reason: "Strong" })
      .mockReturnValueOnce({ score: 40, reason: "Weak" })
      .mockReturnValueOnce({ score: 65, reason: "Ok" });

    const { total } = await startScoreAll({ mode: "heuristic", limit: 3 });
    await waitForScoreAllIdle();

    expect(total).toBe(3);
    expect(scorer.scoreJobSuitability).not.toHaveBeenCalled();
    expect(heuristic.scoreJobHeuristic).toHaveBeenCalledWith(
      expect.objectContaining({ id: "job-0" }),
      { basics: { label: "Engineer" } },
      { penalizeMissingSalary: true, missingSalaryPenalty: 7 },
    );
    expect(jobScoring.resolveJobScoringEnhancements).toHaveBeenCalledWith(
      expect.anything(),
      { useAi: false },
    );
    expect(jobsRepo.updateJob).toHaveBeenCalledTimes(3);
    expect(jobsRepo.updateJob).toHaveBeenCalledWith("job-0", {
      suitabilityScore: 80,
      suitabilityReason: "Strong",
      ...enhancements,
    });
    expect(jobsRepo.updateJob).toHaveBeenCalledWith(
      "job-1",
      expect.objectContaining({ suitabilityScore: 40, status: "skipped" }),
    );
    expect(getScoreAllStatus()).toMatchObject({
      running: false,
      mode: "heuristic",
      total: 3,
      scored: 3,
      failed: 0,
      skipped: 0,
      cancelled: false,
      lastError: null,
    });
  });

  it("llm mode uses failOnMock and persists real scores", async () => {
    const jobsRepo = await import("@server/repositories/jobs");
    const scorer = await import("@server/services/scorer");
    vi.mocked(scorer.scoreJobSuitability).mockResolvedValue({
      score: 77,
      reason: "LLM says good",
    });

    await startScoreAll({ mode: "llm" });
    await waitForScoreAllIdle();

    expect(scorer.scoreJobSuitability).toHaveBeenCalledWith(
      expect.objectContaining({ id: "job-0" }),
      expect.anything(),
      { failOnMock: true },
    );
    expect(jobsRepo.updateJob).toHaveBeenCalledTimes(3);
    expect(getScoreAllStatus().scored).toBe(3);
  });

  it("llm mode never persists on failure and stops after 5 consecutive failures", async () => {
    const jobsRepo = await import("@server/repositories/jobs");
    const scorer = await import("@server/services/scorer");
    vi.mocked(jobsRepo.getUnscoredDiscoveredJobs).mockResolvedValue(
      makeJobs(20),
    );
    vi.mocked(scorer.scoreJobSuitability).mockRejectedValue(
      unavailable("llm_error"),
    );

    await startScoreAll({ mode: "llm", limit: 20 });
    await waitForScoreAllIdle();

    const status = getScoreAllStatus();
    expect(jobsRepo.updateJob).not.toHaveBeenCalled();
    expect(status.scored).toBe(0);
    expect(status.failed).toBeGreaterThanOrEqual(5);
    expect(status.failed).toBeLessThan(20);
    expect(vi.mocked(scorer.scoreJobSuitability).mock.calls.length).toBe(
      status.failed,
    );
    expect(status.skipped).toBe(20 - status.failed);
    expect(status.lastError).toMatch(/5 consecutive failures/);
    expect(status.running).toBe(false);
  });

  it("stops immediately when the LLM reports a missing API key", async () => {
    const jobsRepo = await import("@server/repositories/jobs");
    const scorer = await import("@server/services/scorer");
    vi.mocked(jobsRepo.getUnscoredDiscoveredJobs).mockResolvedValue(
      makeJobs(20),
    );
    vi.mocked(scorer.scoreJobSuitability).mockRejectedValue(
      unavailable("no_api_key"),
    );

    await startScoreAll({ mode: "llm" });
    await waitForScoreAllIdle();

    const status = getScoreAllStatus();
    expect(status.failed).toBeLessThanOrEqual(3);
    expect(status.lastError).toMatch(/API key not configured/);
    expect(jobsRepo.updateJob).not.toHaveBeenCalled();
  });

  it("resets the consecutive failure counter after a success", async () => {
    const jobsRepo = await import("@server/repositories/jobs");
    const scorer = await import("@server/services/scorer");
    vi.mocked(jobsRepo.getUnscoredDiscoveredJobs).mockResolvedValue(
      makeJobs(12),
    );
    // Every third call succeeds, so failures never reach 5 in a row.
    let call = 0;
    vi.mocked(scorer.scoreJobSuitability).mockImplementation(async () => {
      call += 1;
      if (call % 3 === 0) return { score: 60, reason: "ok" };
      throw unavailable("invalid_response");
    });

    await startScoreAll({ mode: "llm" });
    await waitForScoreAllIdle();

    expect(scorer.scoreJobSuitability).toHaveBeenCalledTimes(12);
    expect(getScoreAllStatus()).toMatchObject({ scored: 4, failed: 8 });
  });

  it("cancel stops further jobs", async () => {
    const jobsRepo = await import("@server/repositories/jobs");
    const scorer = await import("@server/services/scorer");
    vi.mocked(jobsRepo.getUnscoredDiscoveredJobs).mockResolvedValue(
      makeJobs(10),
    );
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(scorer.scoreJobSuitability).mockImplementation(async () => {
      await gate;
      return { score: 90, reason: "late" };
    });

    await startScoreAll({ mode: "llm" });
    // Let the workers pick up their first jobs.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(cancelScoreAll()).toBe(true);
    release();
    await waitForScoreAllIdle();

    const status = getScoreAllStatus();
    expect(scorer.scoreJobSuitability).toHaveBeenCalledTimes(3);
    expect(jobsRepo.updateJob).not.toHaveBeenCalled();
    expect(status).toMatchObject({
      running: false,
      cancelled: true,
      scored: 0,
      skipped: 10,
    });
    expect(cancelScoreAll()).toBe(false);
  });

  it("reports status transitions and rejects concurrent starts", async () => {
    const scorer = await import("@server/services/scorer");
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(scorer.scoreJobSuitability).mockImplementation(async () => {
      await gate;
      return { score: 55, reason: "ok" };
    });

    expect(getScoreAllStatus()).toMatchObject({
      running: false,
      mode: null,
      startedAt: null,
    });

    await startScoreAll({ mode: "llm" });
    const running = getScoreAllStatus();
    expect(isScoreAllRunning()).toBe(true);
    expect(running).toMatchObject({ running: true, mode: "llm", total: 3 });
    expect(running.startedAt).not.toBeNull();
    expect(running.finishedAt).toBeNull();
    await expect(startScoreAll({ mode: "heuristic" })).rejects.toThrow(
      /already running/,
    );

    release();
    await waitForScoreAllIdle();

    const done = getScoreAllStatus();
    expect(isScoreAllRunning()).toBe(false);
    expect(done).toMatchObject({ running: false, scored: 3 });
    expect(done.finishedAt).not.toBeNull();
  });
  it("refuses to start while a pipeline run holds the lock", async () => {
    const jobsRepo = await import("@server/repositories/jobs");
    expect(tryAcquirePipelineLock()).toBe(true);
    try {
      await expect(startScoreAll({ mode: "heuristic" })).rejects.toThrow(
        /pipeline run is in progress/,
      );
      expect(isScoreAllRunning()).toBe(false);
      expect(jobsRepo.getUnscoredDiscoveredJobs).not.toHaveBeenCalled();
    } finally {
      releasePipelineLock();
    }
  });

  it("does not auto-skip a job whose status the user changed mid-run", async () => {
    const jobsRepo = await import("@server/repositories/jobs");
    const settingsRepo = await import("@server/repositories/settings");
    const heuristic = await import("@server/services/heuristic-scorer");
    vi.mocked(settingsRepo.getSetting).mockResolvedValue("60");
    vi.mocked(heuristic.scoreJobHeuristic).mockReturnValue({
      score: 10,
      reason: "Weak",
    });
    // job-1 was moved to "ready" by the user after the list was read; the
    // snapshot still says "discovered".
    vi.mocked(jobsRepo.getJobById).mockImplementation(async (id) =>
      createJob({ id, status: id === "job-1" ? "ready" : "discovered" }),
    );

    await startScoreAll({ mode: "heuristic" });
    await waitForScoreAllIdle();

    const payloadFor = (id: string) =>
      vi.mocked(jobsRepo.updateJob).mock.calls.find(([jobId]) => jobId === id)?.[1];
    expect(payloadFor("job-0")).toMatchObject({ status: "skipped" });
    expect(payloadFor("job-1")).toMatchObject({ suitabilityScore: 10 });
    expect(payloadFor("job-1")).not.toHaveProperty("status");
    expect(payloadFor("job-2")).toMatchObject({ status: "skipped" });
  });

  it("uses the same experience priorities as the pipeline", async () => {
    const scorer = await import("@server/services/scorer");
    const heuristic = await import("@server/services/heuristic-scorer");
    const { resolveExperiencePriorities } = await import(
      "@server/pipeline/experience-priorities"
    );
    vi.mocked(scorer.scoreJobSuitability).mockResolvedValue({
      score: 70,
      reason: "ok",
    });
    vi.mocked(heuristic.scoreJobHeuristic).mockReturnValue({
      score: 70,
      reason: "ok",
    });

    // A pipeline run resolved (and remembered) these priorities.
    resolveExperiencePriorities(["entry_level"]);

    await startScoreAll({ mode: "llm" });
    await waitForScoreAllIdle();
    expect(scorer.scoreJobSuitability).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { failOnMock: true, experiencePriorities: ["entry_level"] },
    );

    await startScoreAll({ mode: "heuristic" });
    await waitForScoreAllIdle();
    expect(heuristic.scoreJobHeuristic).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ experiencePriorities: ["entry_level"] }),
    );
  });
});
