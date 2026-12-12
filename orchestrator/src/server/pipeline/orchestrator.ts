/**
 * Main pipeline logic - orchestrates the daily job processing flow.
 *
 * Flow:
 * 1. Run crawler to discover new jobs
 * 2. Score jobs for suitability
 * 3. Leave all jobs in "discovered" for manual processing
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "@infra/logger";
import { trackServerProductEvent } from "@infra/product-analytics";
import { runWithRequestContext } from "@infra/request-context";
import { PIPELINE_EXTRACTOR_SOURCE_IDS } from "@shared/extractors";
import type { PipelineConfig } from "@shared/types";
import { getDataDir } from "../config/dataDir";
import * as jobsRepo from "../repositories/jobs";
import * as pipelineRepo from "../repositories/pipeline";
import { getSetting } from "../repositories/settings";
import { getProfile } from "../services/profile";
import { pickProjectIdsForJob } from "../services/projectSelection";
import {
  extractProjectsFromProfile,
  resolveResumeProjectsSettings,
} from "../services/resumeProjects";
import { generateTailoring } from "../services/summary";
import * as savedSearchesRepo from "../repositories/saved-searches";
import * as searchMatchesRepo from "../repositories/search-matches";
import { isScoreAllRunning } from "../services/score-all-runner";
import { resolveExperiencePriorities } from "./experience-priorities";
import { progressHelpers, resetProgress } from "./progress";
import { ensureOrphanedRunsReconciled } from "./orphaned-runs";
import {
  isPipelineLockHeld,
  PIPELINE_ALREADY_RUNNING_MESSAGE,
  releasePipelineLock,
  SCORE_ALL_BUSY_MESSAGE,
  tryAcquirePipelineLock,
} from "./run-state";
import {
  discoverJobsStep,
  importJobsStep,
  loadProfileStep,
  matchSavedSearchesStep,
  notifyPipelineWebhookStep,
  processJobsStep,
  scoreJobsStep,
  selectJobsStep,
} from "./steps";

const DEFAULT_CONFIG: PipelineConfig = {
  topN: 10,
  minSuitabilityScore: 50,
  sources: [...PIPELINE_EXTRACTOR_SOURCE_IDS],
  outputDir: join(getDataDir(), "pdfs"),
  enableCrawling: true,
  enableScoring: true,
  enableImporting: true,
  enableAutoTailoring: true,
};

// The lock itself lives in ./run-state so score-all can check it cheaply.
let activePipelineRunId: string | null = null;
let cancelRequestedAt: string | null = null;

export {
  PIPELINE_ALREADY_RUNNING_MESSAGE,
  SCORE_ALL_BUSY_MESSAGE,
} from "./run-state";
export { ensureOrphanedRunsReconciled } from "./orphaned-runs";

export type RunPipelineResult = {
  success: boolean;
  jobsDiscovered: number;
  jobsProcessed: number;
  error?: string;
  /** Set when the run was refused because other work holds the lock. */
  busy?: "pipeline" | "score_all";
};

class PipelineCancelledError extends Error {
  constructor(message = "Pipeline cancellation requested") {
    super(message);
    this.name = "PipelineCancelledError";
  }
}

function ensureNotCancelled(): void {
  if (cancelRequestedAt) {
    throw new PipelineCancelledError();
  }
}

/**
 * Run the full job discovery and processing pipeline.
 *
 * Every entry point (API route, webhook, CLI) goes through here, so the
 * pipeline lock and the score-all mutual exclusion are enforced in one place.
 */
export async function runPipeline(
  config: Partial<PipelineConfig> = {},
): Promise<RunPipelineResult> {
  // Score-all and the pipeline both write job scores; never run together.
  // Both sides check-and-set synchronously, so neither can slip past the other.
  if (isScoreAllRunning()) {
    return {
      success: false,
      jobsDiscovered: 0,
      jobsProcessed: 0,
      error: SCORE_ALL_BUSY_MESSAGE,
      busy: "score_all",
    };
  }
  if (!tryAcquirePipelineLock()) {
    return {
      success: false,
      jobsDiscovered: 0,
      jobsProcessed: 0,
      error: PIPELINE_ALREADY_RUNNING_MESSAGE,
      busy: "pipeline",
    };
  }

  // From here on everything is inside try/finally, so the lock is always
  // released, even when creating the run row fails.
  activePipelineRunId = "pending";
  cancelRequestedAt = null;
  let pipelineRunId: string | null = null;
  try {
    resetProgress();
    const mergedConfig = { ...DEFAULT_CONFIG, ...config };
    const experiencePriorities = resolveExperiencePriorities(
      mergedConfig.experiencePriorities,
    );

    await ensureOrphanedRunsReconciled();
    const pipelineRun = await pipelineRepo.createPipelineRun();
    pipelineRunId = pipelineRun.id;
    activePipelineRunId = pipelineRun.id;

    return await runWithRequestContext({ pipelineRunId: pipelineRun.id }, () =>
      executePipelineRun({
        pipelineRunId: pipelineRun.id,
        mergedConfig,
        experiencePriorities,
      }),
    );
  } catch (error) {
    // Reached when setup fails, or when recording the run outcome fails.
    const message = error instanceof Error ? error.message : "Unknown error";
    logger.error("Pipeline run failed outside the run body", {
      pipelineRunId,
      error,
    });
    if (pipelineRunId) {
      await pipelineRepo
        .updatePipelineRun(pipelineRunId, {
          status: "failed",
          completedAt: new Date().toISOString(),
          errorMessage: message,
        })
        .catch((updateError) => {
          logger.error("Failed to mark pipeline run as failed", {
            pipelineRunId,
            error: updateError,
          });
        });
    }
    try {
      progressHelpers.failed(message);
    } catch {
      // Progress reporting must never block lock release.
    }
    return {
      success: false,
      jobsDiscovered: 0,
      jobsProcessed: 0,
      error: message,
    };
  } finally {
    activePipelineRunId = null;
    cancelRequestedAt = null;
    releasePipelineLock();
  }
}

async function executePipelineRun(args: {
  pipelineRunId: string;
  mergedConfig: PipelineConfig;
  experiencePriorities: PipelineConfig["experiencePriorities"];
}): Promise<RunPipelineResult> {
  const { pipelineRunId, mergedConfig, experiencePriorities } = args;
  const pipelineLogger = logger.child({ pipelineRunId });
  let jobsDiscovered = 0;
  let jobsProcessed = 0;
  pipelineLogger.info("Starting pipeline run", {
    topN: mergedConfig.topN,
    minSuitabilityScore: mergedConfig.minSuitabilityScore,
    sources: mergedConfig.sources,
  });

  try {
    ensureNotCancelled();
    const profile = await loadProfileStep();

    ensureNotCancelled();
    const { discoveredJobs } = await discoverJobsStep({
      mergedConfig,
      shouldCancel: () => cancelRequestedAt !== null,
    });

    ensureNotCancelled();
    const { created, newJobIds } = await importJobsStep({ discoveredJobs });
    jobsDiscovered = created;

    ensureNotCancelled();
    await matchSavedSearchesStep({ newJobIds });

    await pipelineRepo.updatePipelineRun(pipelineRunId, {
      jobsDiscovered: created,
    });

    // Scoring feeds selection and tailoring. When it is off, the run stops
    // after discovery and import, so no AI calls are made.
    let scoredCount = 0;
    let processedCount = 0;
    if (mergedConfig.enableScoring !== false) {
      ensureNotCancelled();
      const { unprocessedJobs, scoredJobs } = await scoreJobsStep({
        profile,
        experiencePriorities,
        shouldCancel: () => cancelRequestedAt !== null,
      });
      scoredCount = unprocessedJobs.length;

      // With no enabled saved searches, selection is unfiltered (null).
      const enabledSearches =
        await savedSearchesRepo.listEnabledSavedSearches();
      const matchedJobIds =
        enabledSearches.length > 0
          ? await searchMatchesRepo.listMatchedJobIds()
          : null;

      ensureNotCancelled();
      const jobsToProcess = selectJobsStep({
        scoredJobs,
        mergedConfig,
        matchedJobIds,
      });

      pipelineLogger.info("Selected jobs for processing", {
        candidates: jobsToProcess.length,
      });

      const processResult = await processJobsStep({
        jobsToProcess,
        processJob,
        shouldCancel: () => cancelRequestedAt !== null,
      });
      processedCount = processResult.processedCount;
    } else {
      pipelineLogger.info(
        "Scoring is off; stopping after discovery and import",
      );
    }
    jobsProcessed = processedCount;

    await pipelineRepo.updatePipelineRun(pipelineRunId, {
      status: "completed",
      completedAt: new Date().toISOString(),
      jobsProcessed: processedCount,
    });

    progressHelpers.complete(created, processedCount);
    pipelineLogger.info("Pipeline run completed", {
      jobsDiscovered: created,
      jobsProcessed: processedCount,
    });

    exportQueueInBackground();

    await notifyPipelineWebhookStep("pipeline.completed", {
      pipelineRunId,
      jobsDiscovered: created,
      jobsScored: scoredCount,
      jobsProcessed: processedCount,
    });

    return {
      success: true,
      jobsDiscovered: created,
      jobsProcessed: processedCount,
    };
  } catch (error) {
    if (error instanceof PipelineCancelledError) {
      const message = "Cancelled by user request";
      await pipelineRepo.updatePipelineRun(pipelineRunId, {
        status: "cancelled",
        completedAt: new Date().toISOString(),
        jobsDiscovered,
        jobsProcessed,
        errorMessage: message,
      });
      progressHelpers.cancelled(message);
      pipelineLogger.info("Pipeline run cancelled", {
        jobsDiscovered,
        jobsProcessed,
      });
      return {
        success: false,
        jobsDiscovered,
        jobsProcessed,
        error: message,
      };
    }

    const message = error instanceof Error ? error.message : "Unknown error";

    await pipelineRepo.updatePipelineRun(pipelineRunId, {
      status: "failed",
      completedAt: new Date().toISOString(),
      errorMessage: message,
    });

    progressHelpers.failed(message);
    pipelineLogger.error("Pipeline run failed", error);

    await notifyPipelineWebhookStep("pipeline.failed", {
      pipelineRunId,
      error: message,
    });

    return {
      success: false,
      jobsDiscovered,
      jobsProcessed,
      error: message,
    };
  }
}

function exportQueueInBackground(): void {
  const scriptPath = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../../../export-queue.mjs",
  );
  if (!existsSync(scriptPath)) {
    logger.warn("export-queue.mjs not found, skipping queue export", {
      scriptPath,
    });
    return;
  }
  const child = spawn(process.execPath, [scriptPath], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env },
  });
  child.unref();
  logger.info("Queue export started in background", { scriptPath });
}

export type ProcessJobOptions = {
  force?: boolean;
  requestOrigin?: string | null;
  analyticsOrigin?:
    | "move_to_ready"
    | "generate_pdf"
    | "pipeline"
    | "manual_job_create";
};

/**
 * Step 1: Generate AI summary and suggest projects.
 */
export async function summarizeJob(
  jobId: string,
  options?: ProcessJobOptions,
): Promise<{
  success: boolean;
  error?: string;
}> {
  return runWithRequestContext({ jobId }, async () => {
    const jobLogger = logger.child({ jobId });
    jobLogger.info("Summarizing job");
    try {
      const job = await jobsRepo.getJobById(jobId);
      if (!job) return { success: false, error: "Job not found" };

      const profile = await getProfile(false, jobId);

      // 1. Generate Summary & Tailoring
      let tailoredSummary = job.tailoredSummary;
      let tailoredHeadline = job.tailoredHeadline;
      let tailoredSkills = job.tailoredSkills;
      let tailoredExperience: string | null | undefined = (job as any)
        .tailoredExperience;
      let tailoredProjects: string | null | undefined = (job as any)
        .tailoredProjects;
      let tailoredEducation: string | null | undefined = (job as any)
        .tailoredEducation;
      let tailoredCertifications: string | null | undefined = (job as any)
        .tailoredCertifications;

      if (!tailoredSummary || !tailoredHeadline || options?.force) {
        jobLogger.info("Generating tailoring content");
        const tailoringResult = await generateTailoring(
          job.jobDescription || "",
          profile,
        );
        if (tailoringResult.success && tailoringResult.data) {
          tailoredSummary = tailoringResult.data.summary;
          tailoredHeadline = tailoringResult.data.headline;
          tailoredSkills = JSON.stringify(tailoringResult.data.skills);
          if (tailoringResult.data.experience) {
            tailoredExperience = JSON.stringify(
              tailoringResult.data.experience,
            );
          }
          if (tailoringResult.data.projects) {
            tailoredProjects = JSON.stringify(tailoringResult.data.projects);
          }
          if (tailoringResult.data.education) {
            tailoredEducation = JSON.stringify(tailoringResult.data.education);
          }
          if (tailoringResult.data.certifications) {
            tailoredCertifications = JSON.stringify(
              tailoringResult.data.certifications,
            );
          }
        } else if (options?.force || !tailoredSummary || !tailoredHeadline) {
          return {
            success: false,
            error: `Tailoring failed: ${tailoringResult.error || "unknown error"}`,
          };
        }
      }

      // 2. Suggest Projects
      let selectedProjectIds = job.selectedProjectIds;
      if (!selectedProjectIds || options?.force) {
        jobLogger.info("Selecting projects");
        try {
          const { catalog, selectionItems } =
            extractProjectsFromProfile(profile);
          const overrideResumeProjectsRaw = await getSetting("resumeProjects");
          const { resumeProjects } = resolveResumeProjectsSettings({
            catalog,
            overrideRaw: overrideResumeProjectsRaw,
          });

          const locked = resumeProjects.lockedProjectIds;
          const desiredCount = Math.max(
            0,
            resumeProjects.maxProjects - locked.length,
          );
          const eligibleSet = new Set(resumeProjects.aiSelectableProjectIds);
          const eligibleProjects = selectionItems.filter((p) =>
            eligibleSet.has(p.id),
          );

          const picked = await pickProjectIdsForJob({
            jobDescription: job.jobDescription || "",
            eligibleProjects,
            desiredCount,
          });

          selectedProjectIds = [...locked, ...picked].join(",");
        } catch (error) {
          jobLogger.warn("Failed to suggest projects", error);
        }
      }

      await jobsRepo.updateJob(job.id, {
        tailoredSummary: tailoredSummary ?? undefined,
        tailoredHeadline: tailoredHeadline ?? undefined,
        tailoredSkills: tailoredSkills ?? undefined,
        tailoredExperience: tailoredExperience ?? undefined,
        tailoredProjects: tailoredProjects ?? undefined,
        tailoredEducation: tailoredEducation ?? undefined,
        tailoredCertifications: tailoredCertifications ?? undefined,
        selectedProjectIds: selectedProjectIds ?? undefined,
      });

      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      jobLogger.error("Summarization failed", error);
      return { success: false, error: message };
    }
  });
}

/**
 * Step 2: Mark job as ready (PDF generated on demand by user).
 */
export async function generateFinalPdf(
  jobId: string,
  options?: ProcessJobOptions,
): Promise<{
  success: boolean;
  error?: string;
}> {
  return runWithRequestContext({ jobId }, async () => {
    const jobLogger = logger.child({ jobId });
    jobLogger.info("Marking job as ready");
    try {
      const job = await jobsRepo.getJobById(jobId);
      if (!job) return { success: false, error: "Job not found" };

      await jobsRepo.updateJob(job.id, { status: "ready" });

      const analyticsOrigin = options?.analyticsOrigin ?? "move_to_ready";

      if (job.status !== "ready") {
        void trackServerProductEvent(
          "job_moved_to_ready",
          {
            origin: analyticsOrigin,
            tracer_links_enabled: job.tracerLinksEnabled,
          },
          {
            requestOrigin: options?.requestOrigin ?? null,
            urlPath: "/jobs",
          },
        );
      }

      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      jobLogger.error("Move to ready failed", error);
      return { success: false, error: message };
    }
  });
}

/**
 * Process a single job (runs both steps in sequence).
 */
export async function processJob(
  jobId: string,
  options?: ProcessJobOptions,
): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    // Step 1: Summarize & Select Projects
    const sumResult = await summarizeJob(jobId, options);
    if (!sumResult.success) return sumResult;

    // Step 2: Generate PDF
    const pdfResult = await generateFinalPdf(jobId, options);
    return pdfResult;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, error: message };
  }
}

/**
 * Check if pipeline is currently running.
 */
export function getPipelineStatus(): { isRunning: boolean } {
  return { isRunning: isPipelineLockHeld() };
}

export function requestPipelineCancel(): {
  accepted: boolean;
  pipelineRunId: string | null;
  alreadyRequested: boolean;
} {
  if (!isPipelineLockHeld()) {
    return { accepted: false, pipelineRunId: null, alreadyRequested: false };
  }

  const pipelineRunId =
    activePipelineRunId && activePipelineRunId !== "pending"
      ? activePipelineRunId
      : null;

  if (cancelRequestedAt) {
    return {
      accepted: true,
      pipelineRunId,
      alreadyRequested: true,
    };
  }

  cancelRequestedAt = new Date().toISOString();
  return {
    accepted: true,
    pipelineRunId,
    alreadyRequested: false,
  };
}

export function isPipelineCancelRequested(): boolean {
  return cancelRequestedAt !== null;
}
