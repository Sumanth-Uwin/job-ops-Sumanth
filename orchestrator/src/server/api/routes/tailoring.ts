/**
 * Tailoring API routes — Three-endpoint system for phased resume tailoring
 *
 * POST /api/tailoring/analyze-job          Analyze job description to build success profile
 * POST /api/tailoring/discover-experiences Find hidden experiences matching job requirements
 * POST /api/tailoring/tailor-resume        Generate tailored resume with transparent scoring
 */

import { Router, Request, Response } from "express";
import {
  analyzeJobDescription,
  discoverExperiences,
  tailorResume,
} from "../../services/tailoring";
import { badRequest } from "@infra/errors";
import { ok, fail } from "@infra/http";
import { logger } from "@infra/logger";
import type { ResumeProfile } from "@shared/types";

export const tailoringRouter = Router();

/**
 * POST /api/tailoring/analyze-job
 * Endpoint 1: Analyze job description
 *
 * Request body:
 * - jobDescription: string (required) — Full job description text
 *
 * Response (success):
 * - ok: true
 * - data: { successProfile, gaps, viability }
 *
 * Response (error):
 * - ok: false
 * - error: { code, message }
 */
tailoringRouter.post("/analyze-job", async (req: Request, res: Response) => {
  try {
    const { jobDescription } = req.body as { jobDescription?: unknown };

    // Validation: jobDescription must be a non-empty string
    if (!jobDescription || typeof jobDescription !== "string") {
      return fail(
        res,
        badRequest("jobDescription is required and must be a string"),
      );
    }

    const result = await analyzeJobDescription(jobDescription);
    return ok(res, result);
  } catch (error) {
    logger.error("Error in analyze-job endpoint", { error });
    return fail(
      res,
      badRequest("Internal server error while analyzing job description"),
    );
  }
});

/**
 * POST /api/tailoring/discover-experiences
 * Endpoint 2: Discover hidden experiences
 *
 * Request body:
 * - profile: ResumeProfile (required) — Candidate's resume profile
 * - successProfile: SuccessProfile (required) — From analyze-job output
 * - gaps: Gap[] (required) — From analyze-job output
 *
 * Response (success):
 * - ok: true
 * - data: { newExperiences, enrichedProfile }
 *
 * Response (error):
 * - ok: false
 * - error: { code, message }
 */
tailoringRouter.post(
  "/discover-experiences",
  async (req: Request, res: Response) => {
    try {
      const { profile, successProfile, gaps } = req.body as {
        profile?: unknown;
        successProfile?: unknown;
        gaps?: unknown;
      };

      // Validation: All three fields required
      if (!profile) {
        return fail(res, badRequest("profile is required"));
      }

      if (!successProfile) {
        return fail(res, badRequest("successProfile is required"));
      }

      if (!gaps) {
        return fail(res, badRequest("gaps is required"));
      }

      const result = await discoverExperiences(
        profile as ResumeProfile,
        successProfile,
        gaps,
      );
      return ok(res, result);
    } catch (error) {
      logger.error("Error in discover-experiences endpoint", { error });
      return fail(
        res,
        badRequest(
          "Internal server error while discovering experiences",
        ),
      );
    }
  },
);

/**
 * POST /api/tailoring/tailor-resume
 * Endpoint 3: Tailor resume with transparent matching
 *
 * Request body:
 * - profile: ResumeProfile (required) — Candidate's resume profile
 * - jobDescription: string (required) — Original job description
 * - successProfile: SuccessProfile (required) — From analyze-job output
 *
 * Response (success):
 * - ok: true
 * - data: { headline, summary, skills, experience, matchingAnalysis }
 *
 * Response (error):
 * - ok: false
 * - error: { code, message }
 */
tailoringRouter.post("/tailor-resume", async (req: Request, res: Response) => {
  try {
    const { profile, jobDescription, successProfile } = req.body as {
      profile?: unknown;
      jobDescription?: unknown;
      successProfile?: unknown;
    };

    // Validation: All three fields required
    if (!profile) {
      return fail(res, badRequest("profile is required"));
    }

    if (!jobDescription || typeof jobDescription !== "string") {
      return fail(
        res,
        badRequest("jobDescription is required and must be a string"),
      );
    }

    if (!successProfile) {
      return fail(res, badRequest("successProfile is required"));
    }

    const result = await tailorResume(
      profile as ResumeProfile,
      jobDescription,
      successProfile,
    );
    return ok(res, result);
  } catch (error) {
    logger.error("Error in tailor-resume endpoint", { error });
    return fail(
      res,
      badRequest("Internal server error while tailoring resume"),
    );
  }
});
