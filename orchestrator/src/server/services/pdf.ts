/**
 * Service for generating PDF resumes from tailored LaTeX template content.
 */

import { existsSync } from "node:fs";
import { access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { logger } from "@infra/logger";
import { getDataDir } from "../config/dataDir";
import { compileLatexProjectToPdf } from "./resume-renderer/latex";
import { getJobById } from "@server/repositories/jobs";
import { getLatexResumeRecord } from "@server/repositories/latex-resumes";
import { listResumeMatchesForJob } from "./resume-recommendation";
import { injectAllTailoredContent } from "./latex-parser";

const OUTPUT_DIR = join(getDataDir(), "pdfs");

export interface PdfResult {
  success: boolean;
  pdfPath?: string;
  error?: string;
}

export interface TailoredPdfContent {
  summary?: string | null;
  headline?: string | null;
  skills?: Array<{ name: string; keywords: string[] }> | null;
  experience?: Array<{ company: string; position: string; summary: string }> | null;
}

export interface GeneratePdfOptions {
  tracerLinksEnabled?: boolean;
  requestOrigin?: string | null;
  tracerCompanyName?: string | null;
}

/**
 * Generate a tailored PDF resume for a job using the custom LaTeX template.
 *
 * Flow:
 * 1. Ensure output directory exists
 * 2. Get the job by ID
 * 3. Get resume matches for the job and pick the best one
 * 4. Load the LaTeX resume record
 * 5. Inject tailored content via injectAllTailoredContent
 * 6. Compile via compileLatexProjectToPdf
 * 7. Return { success: true, pdfPath }
 */
export async function generatePdf(
  jobId: string,
  tailoredContent: TailoredPdfContent,
  _jobDescription: string,
  _baseResumePath?: string,
  _selectedProjectIds?: string | null,
  _options?: GeneratePdfOptions,
): Promise<PdfResult> {
  try {
    logger.info("Generating PDF resume", { jobId });

    // Ensure output directory exists
    if (!existsSync(OUTPUT_DIR)) {
      await mkdir(OUTPUT_DIR, { recursive: true });
    }

    const outputPath = join(OUTPUT_DIR, `resume_${jobId}.pdf`);

    const job = await getJobById(jobId);
    if (!job) throw new Error("Job not found for PDF generation");

    const matches = await listResumeMatchesForJob(job);
    const bestMatch = matches[0];
    if (!bestMatch) {
      throw new Error("No LaTeX resumes uploaded. Upload a resume first.");
    }

    const record = await getLatexResumeRecord(bestMatch.resumeId);
    if (!record) throw new Error("Failed to load best matching LaTeX resume");

    let files = record.files;
    files = injectAllTailoredContent(files, {
      headline: tailoredContent.headline,
      skills: tailoredContent.skills,
      experience: tailoredContent.experience,
    });

    // Verify injection worked — sample first bullet from injected work_experience.tex
    const injectedExpFile = files.find((f) => f.path.includes("work_experience.tex"));
    logger.info("LaTeX inject complete", {
      jobId,
      hasWorkExperienceItems: /\\item\s/.test(injectedExpFile?.content ?? ""),
    });

    await compileLatexProjectToPdf({
      files,
      entryFile: record.entryFile,
      outputPath,
      jobId,
    });

    logger.info("PDF generated successfully using custom LaTeX template", {
      jobId,
      outputPath,
      resumeName: record.name,
    });
    return { success: true, pdfPath: outputPath };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    logger.error("PDF generation failed", { jobId, error });
    return { success: false, error: message };
  }
}

/**
 * Check if a PDF exists for a job.
 */
export async function pdfExists(jobId: string): Promise<boolean> {
  const pdfPath = join(OUTPUT_DIR, `resume_${jobId}.pdf`);
  try {
    await access(pdfPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Get the path to a job's PDF.
 */
export function getPdfPath(jobId: string): string {
  return join(OUTPUT_DIR, `resume_${jobId}.pdf`);
}
