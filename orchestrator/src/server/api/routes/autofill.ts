/**
 * Autofill API routes — used by the Chrome extension to pre-generate and
 * retrieve application fill plans without any LLM call at form-fill time.
 *
 * POST /api/autofill/prepare          { jobIds: string[] }
 * GET  /api/autofill/jobs             list ready/preparing jobs
 * GET  /api/autofill/plan/:jobId      retrieve stored fill plan JSON
 * GET  /api/autofill/resume/:jobId    stream resume PDF for DataTransfer upload
 * GET  /api/autofill/profile          parsed apply-details as JSON
 * PATCH /api/autofill/mark-applied/:jobId
 */

import { readFileSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { badRequest, notFound as notFoundError } from "@infra/errors";
import { fail, ok } from "@infra/http";
import { logger } from "@infra/logger";
import { getDataDir } from "@server/config/dataDir";
import { db, schema } from "@server/db/index";
import { getJobById, updateJob } from "@server/repositories/jobs";
import { prepareAutofillPlan } from "@server/services/autofill";
import { inArray } from "drizzle-orm";
import { Router } from "express";

export const autofillRouter = Router();

// CORS for this router is handled by the app-level allowlist (app.ts), which
// permits chrome-extension:// origins. The extension fetches from its popup /
// background service worker, never from content scripts.

function isPathInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * Resolve the resume PDF for a job, only ever returning a real file contained
 * in `<dataDir>/pdfs`. Symlinks are resolved before the containment check.
 */
export async function resolveJobResumePdf(job: {
  id: string;
  pdfPath?: string | null;
}): Promise<string | null> {
  const dataDir = getDataDir();
  const pdfDir = join(dataDir, "pdfs");
  let realPdfDir: string;
  try {
    realPdfDir = await realpath(pdfDir);
  } catch {
    return null;
  }

  const candidates: string[] = [];
  const storedPath = job.pdfPath?.trim();
  if (storedPath) {
    if (storedPath.startsWith("/pdfs/")) {
      candidates.push(join(pdfDir, storedPath.slice("/pdfs/".length)));
    } else if (isAbsolute(storedPath)) {
      candidates.push(storedPath);
    } else {
      candidates.push(resolve(dataDir, storedPath));
    }
  }
  candidates.push(join(pdfDir, `resume_${job.id}.pdf`));

  for (const candidate of candidates) {
    try {
      const realCandidate = await realpath(candidate);
      if (extname(realCandidate).toLowerCase() !== ".pdf") continue;
      if (!isPathInside(realPdfDir, realCandidate)) continue;
      if (!(await stat(realCandidate)).isFile()) continue;
      return realCandidate;
    } catch {
      // missing / unreadable candidate — try the next one
    }
  }
  return null;
}

// POST /api/autofill/prepare — kick off background preparation for selected jobs
autofillRouter.post("/prepare", async (req, res) => {
  const { jobIds } = req.body as { jobIds?: string[] };
  if (!Array.isArray(jobIds) || jobIds.length === 0) {
    return fail(res, badRequest("jobIds array required"));
  }

  const results: { jobId: string; status: string }[] = [];

  for (const jobId of jobIds) {
    const job = await getJobById(jobId);
    if (!job) {
      results.push({ jobId, status: "not_found" });
      continue;
    }
    // Always allow re-preparation (force=true or status not ready)
    const force = (req.body as { force?: boolean }).force;
    if (job.autofillStatus === "ready" && !force) {
      results.push({ jobId, status: "already_ready" });
      continue;
    }
    // Fire-and-forget — client polls /plan/:id for status
    prepareAutofillPlan(job).catch((err) =>
      logger.error("Autofill prepare failed", { jobId, err }),
    );
    results.push({ jobId, status: "preparing" });
  }

  return ok(res, { results });
});

// GET /api/autofill/jobs — jobs with autofill status (for extension popup)
autofillRouter.get("/jobs", async (_req, res) => {
  const rows = await db
    .select({
      id: schema.jobs.id,
      title: schema.jobs.title,
      employer: schema.jobs.employer,
      jobUrl: schema.jobs.jobUrl,
      applicationLink: schema.jobs.applicationLink,
      suitabilityScore: schema.jobs.suitabilityScore,
      autofillStatus: schema.jobs.autofillStatus,
      autofillPreparedAt: schema.jobs.autofillPreparedAt,
      status: schema.jobs.status,
    })
    .from(schema.jobs)
    .where(inArray(schema.jobs.status, ["ready", "discovered"]))
    .orderBy(schema.jobs.suitabilityScore);

  return ok(res, { jobs: rows.reverse() });
});

// GET /api/autofill/plan/:jobId — retrieve pre-generated fill plan
autofillRouter.get("/plan/:jobId", async (req, res) => {
  const job = await getJobById(req.params.jobId);
  if (!job) return fail(res, notFoundError("Job not found"));

  if (job.autofillStatus === "preparing") {
    return ok(res, { status: "preparing" });
  }
  if (job.autofillStatus === "error") {
    return ok(res, { status: "error", error: job.autofillError });
  }
  if (!job.autofillPlan) {
    return ok(res, { status: "not_prepared" });
  }

  let plan: unknown;
  try {
    plan = JSON.parse(job.autofillPlan);
  } catch {
    return fail(res, {
      name: "AppError",
      status: 500,
      code: "INTERNAL_ERROR" as const,
      message: "Corrupt plan JSON",
    });
  }

  return ok(res, { status: "ready", plan });
});

// GET /api/autofill/resume/:jobId — serve PDF for DataTransfer upload in extension
autofillRouter.get("/resume/:jobId", async (req, res) => {
  const job = await getJobById(req.params.jobId);
  if (!job) return fail(res, notFoundError("Job not found"));

  const pdfFile = await resolveJobResumePdf(job);
  if (!pdfFile) {
    return fail(res, notFoundError("No resume PDF found for this job"));
  }

  const slug =
    job.employer
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "job";
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="resume-${slug}.pdf"`,
  );
  return res.sendFile(pdfFile, { dotfiles: "deny" });
});

// GET /api/autofill/profile — parsed apply-details as JSON for extension context
autofillRouter.get("/profile", (_req, res) => {
  // `source` is a label only; never return absolute filesystem paths.
  const candidates = [
    { source: "env:APPLY_DETAILS_PATH", path: process.env.APPLY_DETAILS_PATH },
    {
      source: "career-ops/config/apply-details.txt",
      path: join(
        process.cwd(),
        "..",
        "..",
        "careerops",
        "career-ops",
        "config",
        "apply-details.txt",
      ),
    },
    {
      source: "config/apply-details.txt",
      path: join(process.cwd(), "config", "apply-details.txt"),
    },
  ].filter((c): c is { source: string; path: string } => Boolean(c.path));

  for (const { source, path: p } of candidates) {
    try {
      const raw = readFileSync(p, "utf8");
      const profile: Record<string, string> = {};
      for (const line of raw.split("\n")) {
        if (line.startsWith("#") || !line.includes(":")) continue;
        const idx = line.indexOf(":");
        const key = line.slice(0, idx).trim();
        const val = line.slice(idx + 1).trim();
        if (key && val && !key.startsWith("Q") && !key.startsWith("A")) {
          profile[key] = val;
        }
      }
      return ok(res, { profile, source });
    } catch {
      // try next
    }
  }

  return ok(res, { profile: {}, source: null });
});

// PATCH /api/autofill/mark-applied/:jobId — extension calls this after submission
autofillRouter.patch("/mark-applied/:jobId", async (req, res) => {
  const job = await getJobById(req.params.jobId);
  if (!job) return fail(res, notFoundError("Job not found"));

  await updateJob(job.id, {
    status: "applied",
    appliedAt: new Date().toISOString(),
  });

  logger.info("Job marked applied via extension", {
    jobId: job.id,
    employer: job.employer,
    title: job.title,
  });
  return ok(res, { applied: true });
});
