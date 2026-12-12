/**
 * Generates a tailored cover letter PDF using the LaTeX + tectonic approach:
 * 1. Read main.tex from the cover letter template zip
 * 2. Claude tailors it for the specific job (company, role, JD keywords)
 * 3. Compile with tectonic
 * 4. Save to data/pdfs/cover-letter_{jobId}.pdf
 *
 * Configuration:
 * - COVER_LETTER_TEMPLATE_ZIP: path to a zip containing main.tex. Defaults to
 *   <DATA_DIR>/cover-letter-template.zip, then (legacy) the first
 *   "*cover*letter*.zip" in the sibling career-ops checkout.
 * - TECTONIC_PATH: tectonic executable. Defaults to `tectonic` on PATH, then
 *   (legacy) career-ops/tectonic.exe if it exists.
 */

import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { logger } from "@infra/logger";
import { getDataDir } from "@server/config/dataDir";
import { getSetting } from "@server/repositories/settings";
import type { Job } from "@shared/types";
import { resolveTectonicBinary } from "./resume-renderer/tectonic-binary";

const execFileAsync = promisify(execFile);

// Legacy local layout (sibling career-ops checkout). Only used as a last-resort
// fallback when it exists; configure via env vars instead.
const LEGACY_CAREER_OPS_DIR = join(
  process.cwd(),
  "..",
  "..",
  "..",
  "careerops",
  "career-ops",
);
const COVER_LETTER_ZIP_PATTERN = /cover[\s_-]*letter.*\.zip$/i;
const PDF_DIR = join(getDataDir(), "pdfs");
const TMP_BASE = join(getDataDir(), "tmp");

export interface CoverLetterResult {
  success: boolean;
  pdfPath?: string;
  pdfUrl?: string;
  error?: string;
}

export function resolveCoverLetterTemplateZip(
  env: NodeJS.ProcessEnv = process.env,
  legacyDir: string = LEGACY_CAREER_OPS_DIR,
): string | null {
  const fromEnv = env.COVER_LETTER_TEMPLATE_ZIP?.trim();
  if (fromEnv) return fromEnv;

  const inDataDir = join(getDataDir(), "cover-letter-template.zip");
  if (existsSync(inDataDir)) return inDataDir;

  try {
    const match = readdirSync(legacyDir)
      .filter((name) => COVER_LETTER_ZIP_PATTERN.test(name))
      .sort()[0];
    return match ? join(legacyDir, match) : null;
  } catch {
    return null;
  }
}

export function resolveCoverLetterTectonicBinary(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return resolveTectonicBinary({
    env,
    fallbacks: [join(LEGACY_CAREER_OPS_DIR, "tectonic.exe")],
  });
}

async function readCoverLetterTemplate(): Promise<string> {
  const templateZip = resolveCoverLetterTemplateZip();
  if (!templateZip) {
    throw new Error(
      "Cover letter template not found. Set COVER_LETTER_TEMPLATE_ZIP or place cover-letter-template.zip in the data directory.",
    );
  }
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const AdmZip = require("adm-zip") as new (
    path: string,
  ) => {
    getEntry(name: string): unknown;
    readAsText(entry: unknown): string;
  };
  const zip = new AdmZip(templateZip);
  const entry = zip.getEntry("main.tex");
  if (!entry) throw new Error("main.tex not found in cover letter zip");
  return zip.readAsText(entry);
}

async function callLlm(prompt: string, jobId: string): Promise<string> {
  const apiKey =
    process.env.LLM_API_KEY ||
    process.env.ANTHROPIC_API_KEY ||
    (await getSetting("llmApiKey")) ||
    null;
  if (!apiKey) throw new Error("LLM API key not configured");

  const rawBaseUrl =
    process.env.LLM_BASE_URL ||
    (await getSetting("llmBaseUrl")) ||
    "https://api.anthropic.com";
  const baseUrl = (rawBaseUrl as string).replace(/\/+$/, "");
  const provider =
    process.env.LLM_PROVIDER ||
    (await getSetting("llmProvider")) ||
    "anthropic";
  const model = (await getSetting("model")) || "claude-haiku-4-5-20251001";

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (provider === "anthropic") {
    headers["x-api-key"] = apiKey as string;
    headers["anthropic-version"] = "2023-06-01";
  } else {
    headers["Authorization"] = `Bearer ${apiKey}`;
    if (provider === "openrouter") {
      headers["HTTP-Referer"] = "JobOps";
      headers["X-Title"] = "JobOpsOrchestrator";
    }
  }

  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`LLM API error ${response.status}: ${body.slice(0, 300)}`);
  }

  const data = (await response.json()) as {
    content?: Array<{ type: string; text?: string }>;
  };
  const text = data.content?.find((b) => b.type === "text")?.text ?? "";
  if (!text) throw new Error("LLM returned empty response");
  return text;
}

function extractLatex(text: string): string | null {
  const fenced = text.match(/```(?:latex|tex)\n([\s\S]+?)```/i);
  if (fenced) return fenced[1].trim();
  // If Claude returned raw LaTeX without fences
  if (text.includes("\\documentclass")) return text.trim();
  return null;
}

export async function generateCoverLetterTectonic(
  job: Job,
): Promise<CoverLetterResult> {
  await mkdir(PDF_DIR, { recursive: true });
  await mkdir(TMP_BASE, { recursive: true });

  let template: string;
  try {
    template = await readCoverLetterTemplate();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      error: `Failed to read cover letter template: ${msg}`,
    };
  }

  const jobDescription = (job.jobDescription ?? "").slice(0, 2000);

  let tailored: string;
  try {
    const raw = await callLlm(
      buildPrompt({
        template,
        company: job.employer,
        role: job.title,
        location: job.location ?? "",
        jobDescription,
      }),
      job.id,
    );
    tailored = extractLatex(raw) ?? template;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: `LLM call failed: ${msg}` };
  }

  const tmpDir = join(TMP_BASE, `cl-${job.id}`);
  await mkdir(tmpDir, { recursive: true });

  try {
    await writeFile(join(tmpDir, "main.tex"), tailored, "utf8");

    await execFileAsync(resolveCoverLetterTectonicBinary(), ["main.tex"], {
      timeout: 120_000,
      cwd: tmpDir,
    });

    const compiledPdf = join(tmpDir, "main.pdf");
    const outputPdf = join(PDF_DIR, `cover-letter_${job.id}.pdf`);
    const { copyFile } = await import("node:fs/promises");
    await copyFile(compiledPdf, outputPdf);

    logger.info("Cover letter PDF generated", {
      jobId: job.id,
      company: job.employer,
      outputPdf,
    });
    return {
      success: true,
      pdfPath: outputPdf,
      pdfUrl: `/pdfs/cover-letter_${job.id}.pdf`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error("Cover letter tectonic compile failed", {
      jobId: job.id,
      error: msg,
    });
    return { success: false, error: `Compile failed: ${msg}` };
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

function buildPrompt(opts: {
  template: string;
  company: string;
  role: string;
  location: string;
  jobDescription: string;
}): string {
  return `You are a cover letter tailoring expert. Tailor this LaTeX cover letter for a specific job application.

## Current cover letter (LaTeX)
\`\`\`tex
${opts.template}
\`\`\`

## Target Job
Company: ${opts.company}
Role: ${opts.role}
Location: ${opts.location}

## Job Description (excerpt)
${opts.jobDescription || "(no description available)"}

## Instructions
1. Update the \\begin{letter}{...} address block with the real company name and location
2. Replace any existing company name in the body with: ${opts.company}
3. Replace any existing role title with: ${opts.role}
4. Rewrite the opening paragraph to mention the specific role and 2-3 key JD requirements
5. Adjust one body paragraph to highlight the most relevant experience for this specific role
6. Keep all other content, formatting, and LaTeX commands intact
7. NEVER invent experience — only rephrase existing content
8. Output ONLY the complete LaTeX document inside a \`\`\`tex code block`;
}
