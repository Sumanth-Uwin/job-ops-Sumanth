/**
 * In-process, single-instance background runner that scores every unscored
 * discovered job ("Score all"), either with the LLM or the deterministic
 * heuristic scorer.
 */

import { logger } from "@infra/logger";
import { resolveExperiencePriorities } from "@server/pipeline/experience-priorities";
import { isPipelineLockHeld } from "@server/pipeline/run-state";
import { loadProfileStep } from "@server/pipeline/steps/load-profile";
import {
  loadAutoSkipThreshold,
  persistJobScore,
} from "@server/pipeline/steps/score-jobs";
import * as jobsRepo from "@server/repositories/jobs";
import { asyncPool } from "@server/utils/async-pool";
import type {
  ExperiencePriority,
  Job,
  ScoreAllMode,
  ScoreAllStatus,
} from "@shared/types";
import { scoreJobHeuristic } from "./heuristic-scorer";
import { resolveJobScoringEnhancements } from "./job-scoring";
import { strategies } from "./llm/providers";
import { LlmService } from "./llm/service";
import { scoreJobSuitability } from "./scorer";
import { getEffectiveSettings } from "./settings";

export const SCORE_ALL_DEFAULT_LIMIT = 100;
export const SCORE_ALL_MAX_LIMIT = 500;
export const SCORE_ALL_CONCURRENCY = 3;
export const SCORE_ALL_MAX_CONSECUTIVE_FAILURES = 5;
export const PIPELINE_BUSY_MESSAGE =
  "A pipeline run is in progress. Try again when it finishes.";

/** Thrown by startScoreAll when the pipeline holds the lock. */
export class PipelineBusyError extends Error {
  constructor() {
    super(PIPELINE_BUSY_MESSAGE);
    this.name = "PipelineBusyError";
  }
}

type SuitabilityResult = { score: number; reason: string };
type ScoreFn = (job: Job) => Promise<SuitabilityResult>;

function idleStatus(): ScoreAllStatus {
  return {
    running: false,
    mode: null,
    total: 0,
    scored: 0,
    failed: 0,
    skipped: 0,
    startedAt: null,
    finishedAt: null,
    lastError: null,
    cancelled: false,
  };
}

let status: ScoreAllStatus = idleStatus();
let cancelRequested = false;
let stopRequested = false;
let activeRun: Promise<void> | null = null;

export function isScoreAllRunning(): boolean {
  return status.running;
}

export function getScoreAllStatus(): ScoreAllStatus {
  return { ...status };
}

/** Request cancellation; returns false when nothing is running. */
export function cancelScoreAll(): boolean {
  if (!status.running) return false;
  cancelRequested = true;
  return true;
}

/** Clamp a requested limit to [1, SCORE_ALL_MAX_LIMIT]. */
export function resolveScoreAllLimit(limit?: number): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) {
    return SCORE_ALL_DEFAULT_LIMIT;
  }
  return Math.max(1, Math.min(SCORE_ALL_MAX_LIMIT, Math.floor(limit)));
}

/**
 * True when the configured LLM provider can make calls: either it needs no
 * key (local providers) or a key is present. Mirrors LlmService resolution.
 */
export function isLlmApiKeyConfigured(): boolean {
  const provider = new LlmService().getProvider();
  if (!strategies[provider]?.requiresApiKey) return true;
  const hasKey = (value: string | undefined) => Boolean(value?.trim());
  return (
    hasKey(process.env.LLM_API_KEY) ||
    (provider === "openrouter" && hasKey(process.env.OPENROUTER_API_KEY))
  );
}

/** Number of jobs currently eligible for scoring (discovered + unscored). */
export async function countEligibleJobs(): Promise<number> {
  const jobs = await jobsRepo.getUnscoredDiscoveredJobs();
  return jobs.length;
}

function isScoringUnavailable(
  error: unknown,
): error is Error & { reason: string } {
  // Name-based check so a mocked scorer module cannot break instanceof.
  return error instanceof Error && error.name === "ScoringUnavailableError";
}

async function buildScoreFn(
  mode: ScoreAllMode,
  profile: Record<string, unknown>,
  experiencePriorities: ExperiencePriority[] | undefined,
): Promise<ScoreFn> {
  if (mode === "llm") {
    return (job) =>
      scoreJobSuitability(job, profile, {
        failOnMock: true,
        experiencePriorities,
      });
  }
  const settings = await getEffectiveSettings();
  const options = {
    penalizeMissingSalary: settings.penalizeMissingSalary.value,
    missingSalaryPenalty: settings.missingSalaryPenalty.value,
    experiencePriorities,
  };
  return async (job) => scoreJobHeuristic(job, profile, options);
}

async function runScoreAll(
  mode: ScoreAllMode,
  jobs: Job[],
  experiencePriorities: ExperiencePriority[] | undefined,
): Promise<void> {
  let consecutiveFailures = 0;
  const shouldStop = () => cancelRequested || stopRequested;

  try {
    const profile = await loadProfileStep();
    const scoreFn = await buildScoreFn(mode, profile, experiencePriorities);
    const autoSkipThreshold = await loadAutoSkipThreshold();

    await asyncPool({
      items: jobs,
      concurrency: SCORE_ALL_CONCURRENCY,
      shouldStop,
      task: async (job) => {
        if (shouldStop()) return;
        try {
          const { score, reason } = await scoreFn(job);
          if (cancelRequested) return;
          const enhancements = await resolveJobScoringEnhancements(job, {
            useAi: false,
          });
          await persistJobScore({
            job,
            score,
            reason,
            enhancements,
            autoSkipThreshold,
          });
          status.scored += 1;
          consecutiveFailures = 0;
        } catch (error) {
          status.failed += 1;
          consecutiveFailures += 1;
          const message =
            error instanceof Error ? error.message : String(error);
          // Keep the stop reason once set; in-flight failures still count.
          if (!stopRequested) status.lastError = message;
          logger.warn("Score-all failed to score job", {
            jobId: job.id,
            mode,
            message,
          });
          const noKey =
            isScoringUnavailable(error) && error.reason === "no_api_key";
          if (
            !stopRequested &&
            (noKey || consecutiveFailures >= SCORE_ALL_MAX_CONSECUTIVE_FAILURES)
          ) {
            stopRequested = true;
            status.lastError = noKey
              ? `Stopped: LLM API key not configured (${message})`
              : `Stopped after ${consecutiveFailures} consecutive failures: ${message}`;
          }
        }
      },
    });
  } catch (error) {
    status.lastError = error instanceof Error ? error.message : String(error);
    logger.error("Score-all run failed", { mode, error });
  } finally {
    status.skipped = Math.max(0, status.total - status.scored - status.failed);
    status.cancelled = cancelRequested;
    status.finishedAt = new Date().toISOString();
    status.running = false;
    logger.info("Score-all run finished", { ...status });
  }
}

/**
 * Start a background score-all run. Throws if one is already running, or
 * PipelineBusyError while a pipeline run holds the lock.
 * Resolves once the job list is selected; scoring continues in background.
 *
 * Experience priorities come from the same resolver the pipeline uses:
 * explicit ones win, else the last pipeline run's priorities are reused.
 */
export async function startScoreAll(args: {
  mode: ScoreAllMode;
  limit?: number;
  experiencePriorities?: ExperiencePriority[];
}): Promise<{ total: number }> {
  // Checked and set synchronously (no await before status.running = true),
  // mirroring runPipeline(), so the two can never start together.
  if (isPipelineLockHeld()) {
    throw new PipelineBusyError();
  }
  if (status.running) {
    throw new Error("Score-all is already running");
  }
  const experiencePriorities = resolveExperiencePriorities(
    args.experiencePriorities,
  );
  const limit = resolveScoreAllLimit(args.limit);
  status = {
    ...idleStatus(),
    running: true,
    mode: args.mode,
    startedAt: new Date().toISOString(),
  };
  cancelRequested = false;
  stopRequested = false;

  let jobs: Job[];
  try {
    jobs = await jobsRepo.getUnscoredDiscoveredJobs(limit);
  } catch (error) {
    status.running = false;
    status.finishedAt = new Date().toISOString();
    status.lastError = error instanceof Error ? error.message : String(error);
    throw error;
  }
  status.total = jobs.length;
  logger.info("Score-all run started", { mode: args.mode, total: jobs.length });

  activeRun = runScoreAll(args.mode, jobs, experiencePriorities).finally(() => {
    activeRun = null;
  });
  return { total: jobs.length };
}

/** Test helper: wait for the active run (if any) to settle. */
export async function waitForScoreAllIdle(): Promise<void> {
  await activeRun;
}

/** Test helper: reset in-memory state. */
export function resetScoreAllStateForTests(): void {
  status = idleStatus();
  cancelRequested = false;
  stopRequested = false;
  activeRun = null;
}
