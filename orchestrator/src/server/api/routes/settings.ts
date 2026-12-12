import { badRequest, notFound, upstreamError } from "@infra/errors";
import { asyncRoute, fail, ok } from "@infra/http";
import { logger } from "@infra/logger";
import { getRequestId } from "@infra/request-context";
import { isDemoMode, sendDemoBlocked } from "@server/config/demo";
import { getSetting } from "@server/repositories/settings";
import { setBackupSettings } from "@server/services/backup/index";
import {
  deleteStoredLatexResumes,
  getStoredLatexResume,
  listStoredLatexResumes,
  saveLatexResumeFolder,
  saveLatexResumeZip,
  summarizeLatexResumeUpload,
} from "@server/services/latex-resume-library";
import { LlmService } from "@server/services/llm/service";
import { getEffectiveSettings } from "@server/services/settings";
import { applySettingsUpdates } from "@server/services/settings-update";
import { updateSettingsSchema } from "@shared/settings-schema";
import { type Request, type Response, Router } from "express";
import { z } from "zod";

export const settingsRouter = Router();

const latexResumeFileSchema = z.object({
  path: z.string().trim().min(1).max(260),
  content: z.string().max(200_000),
});

const latexResumeCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  entryFile: z.string().trim().min(1).max(260).optional(),
  files: z.array(latexResumeFileSchema).min(1).max(50),
});

const latexResumeDeleteSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1).max(100),
});

const latexResumeZipSchema = z.object({
  filename: z.string().trim().min(1).max(260),
  name: z.string().trim().min(1).max(120).optional(),
  zipBase64: z.string().trim().min(1).max(20_000_000),
});

function normalizeLlmProviderValue(
  provider: string | null | undefined,
): string | undefined {
  if (!provider) return undefined;
  return provider.trim().toLowerCase().replace(/-/g, "_");
}

function getDefaultValidationBaseUrl(
  provider: string | undefined,
): string | undefined {
  if (provider === "lmstudio") return "http://localhost:1234";
  if (provider === "ollama") return "http://localhost:11434";
  if (provider === "openai_compatible") return "https://api.openai.com";
  return undefined;
}

function normalizeBaseUrlForComparison(
  value: string | null | undefined,
): string {
  return (value ?? "").trim().replace(/\/+$/, "").toLowerCase();
}

function assertHttpBaseUrl(baseUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw badRequest("baseUrl must be a valid http(s) URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw badRequest("baseUrl must use http or https.");
  }
  if (parsed.username || parsed.password) {
    throw badRequest("baseUrl must not contain credentials.");
  }
}

/**
 * Resolve the LLM config for model discovery.
 *
 * Security: the stored API key (DB setting or LLM_API_KEY env) is only ever
 * sent to the stored/effective base URL. When the request overrides baseUrl
 * with a different endpoint, it must supply its own apiKey; otherwise the call
 * is made without any key (preventing stored-key exfiltration to an
 * attacker-chosen host).
 */
async function resolveLlmConfig(input: {
  provider?: string | null;
  apiKey?: string | null;
  baseUrl?: string | null;
}): Promise<{
  provider: string | undefined;
  apiKey: string | null;
  baseUrl: string | undefined;
  allowStoredKey: boolean;
}> {
  const [storedApiKey, storedProvider, storedBaseUrl] = await Promise.all([
    getSetting("llmApiKey"),
    getSetting("llmProvider"),
    getSetting("llmBaseUrl"),
  ]);

  const provider = normalizeLlmProviderValue(
    input.provider?.trim() || storedProvider?.trim() || undefined,
  );
  const usesBaseUrl =
    provider === "lmstudio" ||
    provider === "ollama" ||
    provider === "openai_compatible";
  const hasExplicitBaseUrlOverride =
    input.baseUrl !== undefined && input.baseUrl !== null;
  const storedEffectiveBaseUrl =
    storedBaseUrl?.trim() ||
    process.env.LLM_BASE_URL?.trim() ||
    getDefaultValidationBaseUrl(provider);
  const baseUrl = usesBaseUrl
    ? hasExplicitBaseUrlOverride
      ? input.baseUrl?.trim() || getDefaultValidationBaseUrl(provider)
      : storedBaseUrl?.trim() || getDefaultValidationBaseUrl(provider)
    : undefined;

  if (baseUrl) assertHttpBaseUrl(baseUrl);

  const baseUrlOverridden =
    usesBaseUrl &&
    hasExplicitBaseUrlOverride &&
    normalizeBaseUrlForComparison(baseUrl) !==
      normalizeBaseUrlForComparison(storedEffectiveBaseUrl);
  const allowStoredKey = !baseUrlOverridden;
  const requestApiKey = input.apiKey?.trim() || null;

  return {
    provider,
    apiKey:
      requestApiKey ?? (allowStoredKey ? storedApiKey?.trim() || null : null),
    baseUrl,
    allowStoredKey,
  };
}

/**
 * Build an LlmService that cannot fall back to the stored env API keys.
 * LlmService reads LLM_API_KEY / OPENROUTER_API_KEY synchronously in its
 * constructor, so we hide them for the duration of construction only.
 */
function createLlmServiceWithoutStoredKey(
  options: ConstructorParameters<typeof LlmService>[0],
): LlmService {
  const hiddenKeys = ["LLM_API_KEY", "OPENROUTER_API_KEY"] as const;
  const saved = hiddenKeys.map((key) => [key, process.env[key]] as const);
  for (const key of hiddenKeys) delete process.env[key];
  try {
    return new LlmService(options);
  } finally {
    for (const [key, value] of saved) {
      if (value !== undefined) process.env[key] = value;
    }
  }
}

/**
 * GET /api/settings - Get app settings (effective + defaults)
 */
settingsRouter.get(
  "/",
  asyncRoute(async (_req: Request, res: Response) => {
    const data = await getEffectiveSettings();
    ok(res, data);
  }),
);

/**
 * PATCH /api/settings - Update settings overrides
 */
settingsRouter.patch(
  "/",
  asyncRoute(async (req: Request, res: Response) => {
    if (isDemoMode()) {
      return sendDemoBlocked(
        res,
        "Saving settings is disabled in the public demo.",
        { route: "PATCH /api/settings" },
      );
    }

    const input = updateSettingsSchema.parse(req.body);
    const plan = await applySettingsUpdates(input);

    const data = await getEffectiveSettings();

    if (plan.shouldRefreshBackupScheduler) {
      setBackupSettings({
        enabled: data.backupEnabled.value,
        hour: data.backupHour.value,
        maxCount: data.backupMaxCount.value,
      });
    }
    ok(res, data);
  }),
);

settingsRouter.post(
  "/llm-models",
  asyncRoute(async (req: Request, res: Response) => {
    if (isDemoMode()) {
      ok(res, { models: [] });
      return;
    }

    const provider =
      typeof req.body?.provider === "string" ? req.body.provider : undefined;
    const apiKey =
      typeof req.body?.apiKey === "string" ? req.body.apiKey : undefined;
    const baseUrl =
      typeof req.body?.baseUrl === "string" ? req.body.baseUrl : undefined;
    const resolved = await resolveLlmConfig({ provider, apiKey, baseUrl });

    const llmOptions = {
      provider: resolved.provider,
      apiKey: resolved.apiKey,
      baseUrl: resolved.baseUrl,
    };
    const llm =
      resolved.allowStoredKey || resolved.apiKey
        ? new LlmService(llmOptions)
        : createLlmServiceWithoutStoredKey(llmOptions);

    try {
      const models = await llm.listModels();
      ok(res, { models });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Failed to fetch available LLM models.";
      logger.warn("LLM model discovery failed", {
        requestId: getRequestId() ?? null,
        route: "POST /api/settings/llm-models",
        provider: resolved.provider ?? null,
        hasBaseUrl: Boolean(resolved.baseUrl),
        hasApiKey: Boolean(resolved.apiKey),
        message,
      });
      fail(
        res,
        /api key is missing/i.test(message)
          ? badRequest(message)
          : upstreamError(message),
      );
    }
  }),
);

settingsRouter.get(
  "/latex-resumes",
  asyncRoute(async (_req: Request, res: Response) => {
    const resumes = await listStoredLatexResumes();
    ok(res, { resumes });
  }),
);

settingsRouter.get(
  "/latex-resumes/:id",
  asyncRoute(async (req: Request, res: Response) => {
    const resume = await getStoredLatexResume(req.params.id);
    if (!resume) {
      fail(res, notFound("Resume not found."));
      return;
    }
    ok(res, resume);
  }),
);

settingsRouter.post(
  "/latex-resumes",
  asyncRoute(async (req: Request, res: Response) => {
    const input = latexResumeCreateSchema.parse(req.body);
    logger.info("Saving LaTeX resume folder", {
      requestId: getRequestId() ?? null,
      route: "POST /api/settings/latex-resumes",
      upload: summarizeLatexResumeUpload({
        name: input.name,
        entryFile: input.entryFile,
        fileCount: input.files.length,
      }),
    });

    const resume = await saveLatexResumeFolder(input);
    ok(res, resume, 201);
  }),
);

settingsRouter.delete(
  "/latex-resumes",
  asyncRoute(async (req: Request, res: Response) => {
    const input = latexResumeDeleteSchema.parse(req.body);
    const result = await deleteStoredLatexResumes(input.ids);
    ok(res, result);
  }),
);

settingsRouter.post(
  "/latex-resumes/import-zip",
  asyncRoute(async (req: Request, res: Response) => {
    const input = latexResumeZipSchema.parse(req.body);
    logger.info("Saving zipped LaTeX resume", {
      requestId: getRequestId() ?? null,
      route: "POST /api/settings/latex-resumes/import-zip",
      upload: summarizeLatexResumeUpload({
        name: input.name ?? input.filename,
        fileCount: 1,
      }),
      filename: input.filename,
    });

    const resume = await saveLatexResumeZip(input);
    ok(res, resume, 201);
  }),
);
