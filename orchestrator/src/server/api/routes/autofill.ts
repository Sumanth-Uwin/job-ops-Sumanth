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

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { badRequest, notFound as notFoundError } from "@infra/errors";
import { ok, fail } from "@infra/http";
import { logger } from "@infra/logger";
import { getJobById, updateJob } from "@server/repositories/jobs";
import { prepareAutofillPlan } from "@server/services/autofill";
import { Router } from "express";
import { db, schema } from "@server/db/index";
import { inArray } from "drizzle-orm";
import { getDataDir } from "@server/config/dataDir";

export const autofillRouter = Router();

// Allow Chrome extensions and all local origins
autofillRouter.use((_req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  next();
});
autofillRouter.options("*", (_req, res) => res.sendStatus(204));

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
    .where(
      inArray(schema.jobs.status, ["ready", "discovered"]),
    )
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
    return fail(res, { name: "AppError", status: 500, code: "INTERNAL_ERROR" as const, message: "Corrupt plan JSON" });
  }

  return ok(res, { status: "ready", plan });
});

// GET /api/autofill/resume/:jobId — serve PDF for DataTransfer upload in extension
autofillRouter.get("/resume/:jobId", async (req, res) => {
  const job = await getJobById(req.params.jobId);
  if (!job) return fail(res, notFoundError("Job not found"));

  const dataDir = getDataDir();
  const candidates = [
    job.pdfPath ? join(dataDir, job.pdfPath) : null,
    job.pdfPath ?? null,
  ].filter(Boolean) as string[];

  // Also search pdfs/ folder by employer slug
  const slug = job.employer.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  candidates.push(
    join(dataDir, "pdfs", `${slug}-resume.pdf`),
    join(dataDir, "pdfs", `full-stack-developer-sumanth-pabba-resume-${job.id}.pdf`),
  );

  // Fallback: any resume pdf in pdfs/
  const pdfDir = join(dataDir, "pdfs");
  for (const c of candidates) {
    if (c && existsSync(c)) {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Content-Disposition", `attachment; filename="resume-${slug}.pdf"`);
      return res.sendFile(c);
    }
  }

  // Last resort: first resume PDF found in pdfs/
  try {
    const { readdirSync } = await import("node:fs");
    const pdfs = readdirSync(pdfDir).filter(
      (f) => f.endsWith(".pdf") && f.toLowerCase().includes("resume"),
    );
    if (pdfs.length > 0) {
      const fallback = join(pdfDir, pdfs[0]);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Content-Disposition", `attachment; filename="resume.pdf"`);
      return res.sendFile(fallback);
    }
  } catch {
    // ignore
  }

  return fail(res, notFoundError("No resume PDF found for this job"));
});

// GET /api/autofill/profile — parsed apply-details as JSON for extension context
autofillRouter.get("/profile", (_req, res) => {
  const candidates = [
    process.env.APPLY_DETAILS_PATH,
    join(process.cwd(), "..", "..", "careerops", "career-ops", "config", "apply-details.txt"),
    join(process.cwd(), "config", "apply-details.txt"),
  ].filter(Boolean) as string[];

  for (const p of candidates) {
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
      return ok(res, { profile, source: p });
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

  logger.info("Job marked applied via extension", { jobId: job.id, employer: job.employer, title: job.title });
  return ok(res, { success: true });
});
