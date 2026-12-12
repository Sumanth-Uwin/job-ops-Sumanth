import { logger } from "@infra/logger";
import * as jobsRepo from "@server/repositories/jobs";
import * as settingsRepo from "@server/repositories/settings";
import { resolveJobScoringEnhancements } from "@server/services/job-scoring";
import { scoreJobSuitability } from "@server/services/scorer";
import { asyncPool } from "@server/utils/async-pool";
import type { Job } from "@shared/types";
import { progressHelpers, updateProgress } from "../progress";
import type { ScoredJob } from "./types";

const SCORING_CONCURRENCY = 4;

export type JobScoringEnhancementsResult = Awaited<
  ReturnType<typeof resolveJobScoringEnhancements>
>;

/** Read the configured auto-skip threshold (null when unset). */
export async function loadAutoSkipThreshold(): Promise<number | null> {
  const raw = await settingsRepo.getSetting("autoSkipScoreThreshold");
  return raw ? parseInt(raw, 10) : null;
}

/**
 * Persist a computed score plus its enhancements, auto-skipping the job when
 * the score is below the configured threshold. Shared with bulk "score all".
 */
export async function persistJobScore(args: {
  job: Job;
  score: number;
  reason: string;
  enhancements: JobScoringEnhancementsResult;
  autoSkipThreshold: number | null;
}): Promise<{ autoSkipped: boolean }> {
  const { job, score, reason, enhancements, autoSkipThreshold } = args;
  const belowThreshold =
    job.status !== "applied" &&
    autoSkipThreshold !== null &&
    !Number.isNaN(autoSkipThreshold) &&
    score < autoSkipThreshold;

  // `job` may be a stale snapshot (score-all reads its list up front and
  // scoring takes a while). Re-read the current status right before writing
  // so a status the user set meanwhile is never overwritten with "skipped".
  // Only jobs still in "discovered" are auto-skipped. No awaits on real I/O
  // happen between this read and the write (better-sqlite3 is synchronous).
  let shouldAutoSkip = false;
  if (belowThreshold) {
    const current = await jobsRepo.getJobById(job.id);
    shouldAutoSkip = current?.status === "discovered";
    if (!shouldAutoSkip) {
      logger.info("Skipped auto-skip; job status changed during scoring", {
        jobId: job.id,
        status: current?.status ?? null,
      });
    }
  }

  await jobsRepo.updateJob(job.id, {
    suitabilityScore: score,
    suitabilityReason: reason,
    sponsorMatchScore: enhancements.sponsorMatchScore,
    sponsorMatchNames: enhancements.sponsorMatchNames,
    recommendedResumeId: enhancements.recommendedResumeId,
    recommendedResumeName: enhancements.recommendedResumeName,
    recommendedResumeScore: enhancements.recommendedResumeScore,
    resumeMatches: enhancements.resumeMatches,
    ...(shouldAutoSkip ? { status: "skipped" } : {}),
  });

  if (shouldAutoSkip) {
    logger.info("Auto-skipped job due to low score", {
      jobId: job.id,
      title: job.title,
      score,
      threshold: autoSkipThreshold,
    });
  }
  return { autoSkipped: shouldAutoSkip };
}

export async function scoreJobsStep(args: {
  profile: Record<string, unknown>;
  experiencePriorities?: import("@shared/types").ExperiencePriority[];
  shouldCancel?: () => boolean;
}): Promise<{ unprocessedJobs: Job[]; scoredJobs: ScoredJob[] }> {
  logger.info("Running scoring step");
  const unprocessedJobs = await jobsRepo.getUnscoredDiscoveredJobs();

  // Check if auto-skip threshold is configured
  const autoSkipThreshold = await loadAutoSkipThreshold();

  updateProgress({
    step: "scoring",
    jobsDiscovered: unprocessedJobs.length,
    jobsScored: 0,
    jobsProcessed: 0,
    totalToProcess: 0,
    currentJob: undefined,
  });

  const scoredJobs: ScoredJob[] = [];
  let completed = 0;

  await asyncPool({
    items: unprocessedJobs,
    concurrency: SCORING_CONCURRENCY,
    shouldStop: args.shouldCancel,
    task: async (job) => {
      if (args.shouldCancel?.()) return;

      const hasCachedScore =
        typeof job.suitabilityScore === "number" &&
        !Number.isNaN(job.suitabilityScore);

      if (hasCachedScore) {
        completed += 1;
        progressHelpers.scoringJob(
          completed,
          unprocessedJobs.length,
          `${job.title} (cached)`,
        );
        scoredJobs.push({
          ...job,
          suitabilityScore: job.suitabilityScore as number,
          suitabilityReason: job.suitabilityReason ?? "",
        });
        return;
      }

      const { score, reason } = await scoreJobSuitability(job, args.profile, {
        experiencePriorities: args.experiencePriorities,
      });
      if (args.shouldCancel?.()) return;

      const enhancements = await resolveJobScoringEnhancements(job);
      await persistJobScore({
        job,
        score,
        reason,
        enhancements,
        autoSkipThreshold,
      });

      completed += 1;
      progressHelpers.scoringJob(completed, unprocessedJobs.length, job.title);
      scoredJobs.push({
        ...job,
        suitabilityScore: score,
        suitabilityReason: reason,
      });
    },
  });

  progressHelpers.scoringComplete(scoredJobs.length);
  logger.info("Scoring step completed", {
    scoredJobs: scoredJobs.length,
    concurrency: SCORING_CONCURRENCY,
  });

  return { unprocessedJobs, scoredJobs };
}
