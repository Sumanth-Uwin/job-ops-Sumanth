/**
 * Generates a tailored resume PDF using the LaTeX + tectonic approach:
 * 1. Fetch LaTeX resume files from DB (recommended resume for the job)
 * 2. Call Claude to tailor header.tex, skills.tex, work_experience.tex for the job
 * 3. Write all .tex files to a temp dir, compile with tectonic.exe
 * 4. Save to data/pdfs/resume_{jobId}.pdf
 */

import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { logger } from "@infra/logger";
import { getDataDir } from "@server/config/dataDir";
import { getLatexResumeRecord, listLatexResumeRecords } from "@server/repositories/latex-resumes";
import { getSetting } from "@server/repositories/settings";
import type { Job } from "@shared/types";

const execFileAsync = promisify(execFile);

const CAREER_OPS_DIR = join(process.cwd(), "..", "..", "..", "careerops", "career-ops");
const TECTONIC_EXE = join(CAREER_OPS_DIR, "tectonic.exe");
const PDF_DIR = join(getDataDir(), "pdfs");
const TMP_BASE = join(getDataDir(), "tmp");

export interface PdfHtmlResult {
  success: boolean;
  pdfPath?: string;
  pdfUrl?: string;
  error?: string;
}

// Files Claude tailors; everything else is copied unchanged
const TAILORED_FILES = ["header.tex", "skills.tex", "work_experience.tex"];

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
  const provider = process.env.LLM_PROVIDER || (await getSetting("llmProvider")) || "anthropic";
  const model = (await getSetting("model")) || "claude-haiku-4-5-20251001";

  const headers: Record<string, string> = { "Content-Type": "application/json" };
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

  logger.debug("LLM tailoring response received", { jobId, length: text.length });
  return text;
}

function parseTailoredFiles(
  text: string,
  originals: Record<string, string>,
): Record<string, string> {
  const result: Record<string, string> = { ...originals };

  for (const filename of TAILORED_FILES) {
    // Find the ## filename heading, then grab the first code block that follows it
    const escapedName = filename.replace(".", "\\.");
    const pattern = new RegExp(
      `##\\s*${escapedName}[^\\n]*\\n[\\s\\S]*?\`\`\`(?:latex|tex)?\\n([\\s\\S]+?)\`\`\``,
      "i",
    );
    const match = text.match(pattern);
    if (match && match[1].trim().length > 20) {
      result[filename] = match[1].trim();
      logger.debug("Parsed tailored file", { filename, length: match[1].trim().length });
    } else {
      logger.warn("Could not parse tailored file, keeping original", { filename });
    }
  }

  return result;
}

export async function generateHtmlResumePdf(job: Job): Promise<PdfHtmlResult> {
  await mkdir(PDF_DIR, { recursive: true });
  await mkdir(TMP_BASE, { recursive: true });

  // Resolve LaTeX resume record
  const resumeId = job.recommendedResumeId ?? job.selectedResumeId ?? null;
  let record = resumeId ? await getLatexResumeRecord(resumeId) : null;
  if (!record) {
    const all = await listLatexResumeRecords();
    if (all.length === 0) {
      return { success: false, error: "No LaTeX resume found. Upload a resume in Settings first." };
    }
    record = await getLatexResumeRecord(all[0].id);
  }
  if (!record) return { success: false, error: "Failed to load LaTeX resume record." };

  const originalFiles: Record<string, string> = {};
  for (const f of record.files) originalFiles[f.path] = f.content;

  // Call Claude to tailor the three key files
  const jobDescription = (job.jobDescription ?? "").slice(0, 3000);
  const company = job.employer;
  const role = job.title;

  let tailoredFiles: Record<string, string>;
  try {
    const rawResponse = await callLlm(
      buildTailoringPrompt({
        header: originalFiles["header.tex"] ?? "",
        skills: originalFiles["skills.tex"] ?? "",
        workExperience: originalFiles["work_experience.tex"] ?? "",
        company,
        role,
        jobDescription,
      }),
      job.id,
    );
    tailoredFiles = parseTailoredFiles(rawResponse, originalFiles);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: `LLM call failed: ${msg}` };
  }

  // Write all .tex files to temp dir
  const slug = `${job.id}`;
  const tmpDir = join(TMP_BASE, `latex-${slug}`);
  await mkdir(tmpDir, { recursive: true });

  try {
    for (const [filename, content] of Object.entries(tailoredFiles)) {
      await writeFile(join(tmpDir, filename), content, "utf8");
    }
    // Write any files not in tailoredFiles (shouldn't happen, but safety net)
    for (const [filename, content] of Object.entries(originalFiles)) {
      if (!(filename in tailoredFiles)) {
        await writeFile(join(tmpDir, filename), content, "utf8");
      }
    }

    // Compile with tectonic
    await execFileAsync(TECTONIC_EXE, [record.entryFile], {
      timeout: 120_000,
      cwd: tmpDir,
    });

    // Move compiled PDF to data/pdfs
    const compiledPdf = join(tmpDir, record.entryFile.replace(/\.tex$/, ".pdf"));
    const outputPdf = join(PDF_DIR, `resume_${job.id}.pdf`);
    const { copyFile } = await import("node:fs/promises");
    await copyFile(compiledPdf, outputPdf);

    logger.info("LaTeX resume PDF generated", { jobId: job.id, company, role, outputPdf });
    return {
      success: true,
      pdfPath: outputPdf,
      pdfUrl: `/pdfs/resume_${job.id}.pdf`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error("LaTeX compilation failed", { jobId: job.id, error: msg });
    return { success: false, error: `LaTeX compile failed: ${msg}` };
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

function buildTailoringPrompt(opts: {
  header: string;
  skills: string;
  workExperience: string;
  company: string;
  role: string;
  jobDescription: string;
}): string {
  return `You are a resume tailoring expert. Tailor these LaTeX resume files for a specific job application.
ONLY modify the content where relevant — keep all LaTeX commands and structure intact.

## Current header.tex
\`\`\`tex
${opts.header}
\`\`\`

## Current skills.tex
\`\`\`tex
${opts.skills}
\`\`\`

## Current work_experience.tex
\`\`\`tex
${opts.workExperience}
\`\`\`

## Target Job
Company: ${opts.company}
Role: ${opts.role}

## Job Description (excerpt)
${opts.jobDescription || "(no description available)"}

## Instructions
1. **header.tex** — Update the subtitle/headline to match the role title and 2-3 key JD keywords
2. **skills.tex** — Reorder skill bullets to put JD-relevant technologies first
3. **work_experience.tex** — Reorder bullets within each job so the most JD-relevant ones appear first

Rules:
- NEVER invent or add experience that isn't in the original
- NEVER change company names, dates, or factual achievements
- Keep ALL LaTeX syntax intact — only reorder or lightly rephrase existing content
- Return all three files, each in a labeled \`\`\`tex code block

## header.tex
\`\`\`tex
[modified header.tex here]
\`\`\`

## skills.tex
\`\`\`tex
[modified skills.tex here]
\`\`\`

## work_experience.tex
\`\`\`tex
[modified work_experience.tex here]
\`\`\``;
}
