import { badRequest, conflict, toAppError } from "@infra/errors";
import { fail, ok } from "@infra/http";
import { logger } from "@infra/logger";
import { runWithRequestContext } from "@infra/request-context";
import { getPipelineStatus } from "@server/pipeline/index";
import {
  cancelScoreAll,
  countEligibleJobs,
  getScoreAllStatus,
  isLlmApiKeyConfigured,
  isScoreAllRunning,
  PipelineBusyError,
  resolveScoreAllLimit,
  SCORE_ALL_MAX_LIMIT,
  startScoreAll,
} from "@server/services/score-all-runner";
import type {
  ScoreAllCancelResponse,
  ScoreAllDryRunResponse,
  ScoreAllStartResponse,
  ScoreAllStatus,
} from "@shared/types";
import { type Request, type Response, Router } from "express";
import { z } from "zod";

export const scoreAllRouter = Router();

const scoreAllSchema = z.object({
  mode: z.enum(["llm", "heuristic"]).default("llm"),
  limit: z.number().int().min(1).max(SCORE_ALL_MAX_LIMIT).optional(),
  dryRun: z.boolean().optional(),
});

const NO_API_KEY_MESSAGE =
  'No LLM API key is configured, so LLM scoring is unavailable. Configure an API key in Settings, or use mode "heuristic" to score without an LLM.';

/**
 * POST /api/jobs/score-all - Score unscored discovered jobs in the background.
 */
scoreAllRouter.post("/", async (req: Request, res: Response) => {
  try {
    const parsed = scoreAllSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return fail(
        res,
        badRequest(parsed.error.message, parsed.error.flatten()),
      );
    }
    const { mode, limit, dryRun } = parsed.data;
    const apiKeyConfigured = isLlmApiKeyConfigured();

    if (dryRun) {
      const eligibleCount = await countEligibleJobs();
      const data: ScoreAllDryRunResponse = {
        eligibleCount,
        willScore: Math.min(eligibleCount, resolveScoreAllLimit(limit)),
        mode,
        apiKeyConfigured,
      };
      return ok(res, data);
    }

    if (getPipelineStatus().isRunning) {
      return fail(
        res,
        conflict("A pipeline run is in progress. Try again when it finishes."),
      );
    }
    if (isScoreAllRunning()) {
      return fail(res, conflict("Score all is already running."));
    }
    if (mode === "llm" && !apiKeyConfigured) {
      return fail(res, badRequest(NO_API_KEY_MESSAGE));
    }

    const { total } = await runWithRequestContext({}, () =>
      startScoreAll({ mode, limit }),
    );
    const data: ScoreAllStartResponse = { started: true, total };
    ok(res, data, 202);
  } catch (error) {
    if (error instanceof PipelineBusyError) {
      return fail(
        res,
        conflict("A pipeline run is in progress. Try again when it finishes."),
      );
    }
    logger.error("Failed to start score-all", { error });
    fail(res, toAppError(error));
  }
});

/**
 * GET /api/jobs/score-all/status - Current or last score-all run status.
 */
scoreAllRouter.get("/status", (_req: Request, res: Response) => {
  const data: ScoreAllStatus = getScoreAllStatus();
  ok(res, data);
});

/**
 * POST /api/jobs/score-all/cancel - Stop scoring further jobs.
 */
scoreAllRouter.post("/cancel", (_req: Request, res: Response) => {
  if (!cancelScoreAll()) {
    return fail(res, conflict("No score-all run to cancel"));
  }
  const data: ScoreAllCancelResponse = { cancelled: true };
  ok(res, data);
});
