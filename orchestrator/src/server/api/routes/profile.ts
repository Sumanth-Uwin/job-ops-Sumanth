import { toAppError } from "@infra/errors";
import { fail, ok } from "@infra/http";
import { isDemoMode } from "@server/config/demo";
import { DEMO_PROJECT_CATALOG } from "@server/config/demo-defaults";
import { getSetting } from "@server/repositories/settings";
import {
  clearStoredLatexProfileCache,
  getStoredLatexProfile,
  saveLatexProfileDocument,
} from "@server/services/local-profile";
import { parseLatexProfile } from "@server/services/latex-profile";
import { clearProfileCache, getProfile } from "@server/services/profile";
import { extractProjectsFromProfile } from "@server/services/resumeProjects";
import {
  clearRxResumeResumeCache,
  getResume,
  RxResumeAuthConfigError,
} from "@server/services/rxresume";
import { getConfiguredRxResumeBaseResumeId } from "@server/services/rxresume/baseResumeId";
import { type Request, type Response, Router } from "express";
import { z } from "zod";

export const profileRouter = Router();

const latexProfilePreviewSchema = z.object({
  latex: z.string().trim().min(1).max(500_000),
});

const latexProfileSaveSchema = z.object({
  latex: z.string().trim().min(1).max(500_000),
  profile: z.record(z.string(), z.unknown()),
});

/**
 * GET /api/profile/projects - Get all projects available in the base resume
 */
profileRouter.get("/projects", async (_req: Request, res: Response) => {
  try {
    if (isDemoMode()) {
      ok(res, DEMO_PROJECT_CATALOG);
      return;
    }
    const profile = await getProfile();
    const { catalog } = extractProjectsFromProfile(profile);
    ok(res, catalog);
  } catch (error) {
    fail(res, toAppError(error));
  }
});

/**
 * GET /api/profile - Get the full base resume profile
 */
profileRouter.get("/", async (_req: Request, res: Response) => {
  try {
    const profile = await getProfile();
    ok(res, profile);
  } catch (error) {
    fail(res, toAppError(error));
  }
});

/**
 * GET /api/profile/status - Check if base resume is configured and accessible
 */
profileRouter.get("/status", async (_req: Request, res: Response) => {
  try {
    const profileSource = (await getSetting("profileSource")) ?? "rxresume";

    if (profileSource === "latex") {
      const latexProfile = await getStoredLatexProfile();
      ok(res, {
        exists: Boolean(latexProfile?.profile),
        error: latexProfile?.profile
          ? null
          : "No LaTeX profile saved yet. Upload and save a LaTeX resume first.",
      });
      return;
    }

    const { resumeId: rxresumeBaseResumeId } =
      await getConfiguredRxResumeBaseResumeId();

    if (!rxresumeBaseResumeId) {
      ok(res, {
        exists: false,
        error:
          "No base resume selected. Please select a resume from your Reactive Resume account in Settings.",
      });
      return;
    }

    // Verify the resume is accessible
    try {
      const resume = await getResume(rxresumeBaseResumeId);
      if (!resume.data || typeof resume.data !== "object") {
        ok(res, {
          exists: false,
          error: "Selected resume is empty or invalid.",
        });
        return;
      }

      ok(res, { exists: true, error: null });
    } catch (error) {
      if (error instanceof RxResumeAuthConfigError) {
        ok(res, { exists: false, error: error.message });
        return;
      }
      throw error;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    ok(res, { exists: false, error: message });
  }
});

/**
 * POST /api/profile/refresh - Clear profile cache and refetch from Reactive Resume
 */
profileRouter.post("/refresh", async (_req: Request, res: Response) => {
  try {
    clearProfileCache();
    clearRxResumeResumeCache();
    clearStoredLatexProfileCache();
    const profile = await getProfile(true);
    ok(res, profile);
  } catch (error) {
    fail(res, toAppError(error));
  }
});

profileRouter.get("/latex", async (_req: Request, res: Response) => {
  try {
    const document = await getStoredLatexProfile();
    ok(res, document);
  } catch (error) {
    fail(res, toAppError(error));
  }
});

profileRouter.post("/latex/preview", async (req: Request, res: Response) => {
  try {
    const input = latexProfilePreviewSchema.parse(req.body);
    const profile = parseLatexProfile(input.latex);
    ok(res, profile);
  } catch (error) {
    fail(res, toAppError(error));
  }
});

profileRouter.post("/latex", async (req: Request, res: Response) => {
  try {
    const input = latexProfileSaveSchema.parse(req.body);
    const document = await saveLatexProfileDocument({
      latex: input.latex,
      profile: input.profile as never,
    });
    clearProfileCache();
    ok(res, document);
  } catch (error) {
    fail(res, toAppError(error));
  }
});
