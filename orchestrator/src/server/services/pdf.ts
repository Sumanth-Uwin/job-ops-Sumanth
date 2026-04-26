/**
 * Service for generating PDF resumes from tailored Reactive Resume data.
 */

import { existsSync } from "node:fs";
import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { logger } from "@infra/logger";
import { getSetting } from "@server/repositories/settings";
import { settingsRegistry } from "@shared/settings-registry";
import type { PdfRenderer, ResumeProfile } from "@shared/types";
import { getDataDir } from "../config/dataDir";
import { renderLatexPdf } from "./resume-renderer/latex";
import type {
  LatexResumeContactItem,
  LatexResumeDocument,
  LatexResumeEntry,
  LatexResumeSkillGroup,
} from "./resume-renderer/types";
import { getProfile } from "./profile";
import { renderResumePdf } from "./resume-renderer";
import { compileLatexProjectToPdf } from "./resume-renderer/latex";
import { getJobById } from "@server/repositories/jobs";
import { getLatexResumeRecord } from "@server/repositories/latex-resumes";
import { listResumeMatchesForJob } from "./resume-recommendation";
import { injectAllTailoredContent } from "./latex-parser";
import {
  deleteResume as deleteRxResume,
  exportResumePdf as exportRxResumePdf,
  getResume as getRxResume,
  importResume as importRxResume,
  prepareTailoredResumeForPdf,
} from "./rxresume";
import { getConfiguredRxResumeBaseResumeId } from "./rxresume/baseResumeId";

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

async function resolvePdfRenderer(): Promise<PdfRenderer> {
  const storedValue = await getSetting("pdfRenderer");
  return (
    settingsRegistry.pdfRenderer.parse(storedValue ?? undefined) ??
    settingsRegistry.pdfRenderer.default()
  );
}

function parseSelectedProjectIds(selectedProjectIds?: string | null): Set<string> | null {
  if (selectedProjectIds === null || selectedProjectIds === undefined) {
    return null;
  }

  const ids = selectedProjectIds
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  return new Set(ids);
}

function normalizeText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function parseSkillGroups(
  skills: TailoredPdfContent["skills"],
  profile: ResumeProfile,
): LatexResumeSkillGroup[] {
  if (Array.isArray(skills) && skills.length > 0) {
    return skills
      .map((skillGroup) => ({
        name: skillGroup.name?.trim(),
        keywords: Array.isArray(skillGroup.keywords)
          ? skillGroup.keywords
              .map((keyword) => keyword?.trim())
              .filter((keyword): keyword is string => Boolean(keyword))
          : [],
      }))
      .filter(
        (skillGroup): skillGroup is LatexResumeSkillGroup =>
          Boolean(skillGroup.name),
      )
      .map((skillGroup) => ({
        name: skillGroup.name,
        keywords: skillGroup.keywords,
      }));
  }

  const profileSkills = profile.sections?.skills?.items ?? [];
  return profileSkills
    .filter((item) => item?.visible !== false)
    .map((item) => ({
      name: item.name?.trim(),
      keywords: Array.isArray(item.keywords)
        ? item.keywords
            .map((keyword) => keyword?.trim())
            .filter((keyword): keyword is string => Boolean(keyword))
        : [],
    }))
    .filter(
      (skillGroup): skillGroup is LatexResumeSkillGroup =>
        Boolean(skillGroup.name),
    )
    .map((skillGroup) => ({
      name: skillGroup.name,
      keywords: skillGroup.keywords,
    }));
}

function parseBulletLines(value: unknown): string[] {
  if (typeof value !== "string") return [];

  return value
    .split(/\n+/)
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter(Boolean);
}

function mapExperienceEntries(profile: ResumeProfile): LatexResumeEntry[] {
  const items = profile.sections?.experience?.items ?? [];
  const entries: LatexResumeEntry[] = [];

  for (const item of items) {
    if (!item || item.visible === false) continue;

    const title = normalizeText(item.company);
    if (!title) continue;

    const subtitleParts = [
      normalizeText(item.position),
      normalizeText(item.location),
    ].filter((part): part is string => Boolean(part));

    entries.push({
      title,
      subtitle: subtitleParts.length > 0 ? subtitleParts.join(" | ") : null,
      date: normalizeText(item.date),
      bullets: parseBulletLines(item.summary),
    });
  }

  return entries;
}

function mapEducationEntries(profile: ResumeProfile): LatexResumeEntry[] {
  const educationSection = (profile.sections?.education as
    | {
        items?: Array<{
          institution?: string;
          area?: string;
          studyType?: string;
          date?: string;
          summary?: string;
          visible?: boolean;
        }>;
      }
    | undefined);
  const items = educationSection?.items ?? [];

  const entries: LatexResumeEntry[] = [];

  for (const item of items) {
    if (!item || item.visible === false) continue;

    const title = normalizeText(item.institution);
    if (!title) continue;

    const study = normalizeText(item.studyType);
    const area = normalizeText(item.area);
    const subtitle = study && area ? `${study} in ${area}` : study ?? area;

    entries.push({
      title,
      subtitle,
      date: normalizeText(item.date),
      bullets: parseBulletLines(item.summary),
    });
  }

  return entries;
}

function mapProjectEntries(
  profile: ResumeProfile,
  selectedProjectIds?: string | null,
): LatexResumeEntry[] {
  const selectedIds = parseSelectedProjectIds(selectedProjectIds);
  const items = profile.sections?.projects?.items ?? [];

  const entries: LatexResumeEntry[] = [];

  for (const item of items) {
    if (!item || item.visible === false) continue;
    if (selectedIds && !selectedIds.has(item.id)) continue;

    const title = normalizeText(item.name);
    if (!title) continue;

    const keywordSummary = Array.isArray(item.keywords)
      ? item.keywords
          .map((keyword) => keyword?.trim())
          .filter((keyword): keyword is string => Boolean(keyword))
          .join(", ")
      : null;

    entries.push({
      title,
      subtitle: keywordSummary || normalizeText(item.description),
      date: normalizeText(item.date),
      bullets: parseBulletLines(item.summary || item.description),
      url: normalizeText(item.url),
    });
  }

  return entries;
}

function buildLatexContactItems(profile: ResumeProfile): LatexResumeContactItem[] {
  const basics = profile.basics;
  const items: LatexResumeContactItem[] = [];

  const phone = normalizeText(basics?.phone);
  if (phone) items.push({ text: phone });

  const email = normalizeText(basics?.email);
  if (email) items.push({ text: email, url: `mailto:${email}` });

  const website = normalizeText(basics?.url);
  if (website) items.push({ text: website, url: website });

  for (const profileItem of basics?.profiles ?? []) {
    const url = normalizeText(profileItem.url);
    if (!url) continue;
    items.push({
      text:
        normalizeText(profileItem.network) ??
        normalizeText(profileItem.username) ??
        url,
      url,
    });
  }

  return items;
}

function buildLatexDocument(args: {
  profile: ResumeProfile;
  tailoredContent: TailoredPdfContent;
  selectedProjectIds?: string | null;
}): LatexResumeDocument {
  const { profile, tailoredContent, selectedProjectIds } = args;

  // Clone profile to override experience safely
  const tempProfile = JSON.parse(JSON.stringify(profile)) as ResumeProfile;
  if (tailoredContent.experience && tailoredContent.experience.length > 0) {
    const items = tempProfile.sections?.experience?.items;
    if (items) {
      for (const item of items) {
        if (!item.company || !item.position) continue;
        const match = tailoredContent.experience.find(
          (te) => te.company.trim() === item.company.trim() && te.position.trim() === item.position.trim()
        );
        if (match) {
          item.summary = match.summary;
        }
      }
    }
  }

  return {
    name:
      normalizeText(profile.basics?.name) ??
      normalizeText(profile.basics?.label) ??
      "Resume",
    headline:
      normalizeText(tailoredContent.headline) ??
      normalizeText(profile.basics?.headline) ??
      normalizeText(profile.basics?.label),
    contactItems: buildLatexContactItems(profile),
    summary:
      normalizeText(tailoredContent.summary) ??
      normalizeText(profile.sections?.summary?.content) ??
      normalizeText(profile.basics?.summary),
    experience: mapExperienceEntries(tempProfile),
    education: mapEducationEntries(profile),
    projects: mapProjectEntries(profile, selectedProjectIds),
    skillGroups: parseSkillGroups(tailoredContent.skills, profile),
  };
}

async function downloadRxResumePdf(
  url: string,
  outputPath: string,
): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Reactive Resume PDF download failed with HTTP ${response.status}.`,
    );
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  await writeFile(outputPath, bytes);
}

async function renderRxResumePdf(args: {
  preparedResume: Awaited<ReturnType<typeof prepareTailoredResumeForPdf>>;
  outputPath: string;
  jobId: string;
}): Promise<void> {
  const { preparedResume, outputPath, jobId } = args;
  let importedResumeId: string | null = null;

  try {
    importedResumeId = await importRxResume(
      {
        name: `JobOps Tailored Resume ${jobId}`,
        data: preparedResume.data,
      },
      { mode: preparedResume.mode },
    );

    const downloadUrl = await exportRxResumePdf(importedResumeId, {
      mode: preparedResume.mode,
    });
    await downloadRxResumePdf(downloadUrl, outputPath);
  } finally {
    if (importedResumeId) {
      try {
        await deleteRxResume(importedResumeId, { mode: preparedResume.mode });
      } catch (error) {
        logger.warn("Failed to clean up temporary Reactive Resume PDF export", {
          jobId,
          importedResumeId,
          error,
        });
      }
    }
  }
}

/**
 * Generate a tailored PDF resume for a job using the configured resume source.
 *
 * Flow:
 * 1. Prepare resume data with tailored content and project selection
 * 2. Normalize the tailored resume into the renderer document model
 * 3. Render a PDF with the active renderer
 */
export async function generatePdf(
  jobId: string,
  tailoredContent: TailoredPdfContent,
  jobDescription: string,
  _baseResumePath?: string, // Deprecated: now always uses configured Reactive Resume base resume
  selectedProjectIds?: string | null,
  options?: GeneratePdfOptions,
): Promise<PdfResult> {
  let renderer: PdfRenderer | null = null;

  try {
    renderer = await resolvePdfRenderer();
    logger.info("Generating PDF resume", { jobId, renderer });

    // Ensure output directory exists
    if (!existsSync(OUTPUT_DIR)) {
      await mkdir(OUTPUT_DIR, { recursive: true });
    }

    const profileSource = (await getSetting("profileSource")) ?? "rxresume";
    const outputPath = join(OUTPUT_DIR, `resume_${jobId}.pdf`);

    if (renderer === "latex" && profileSource === "latex") {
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
      const firstItemMatch = injectedExpFile?.content?.match(/\\item\s+(.{0,100})/);
      logger.info("LaTeX inject complete — first bullet in work_experience.tex after inject", {
        jobId,
        firstInjectedBullet: firstItemMatch?.[1]?.trim() ?? "(no \\item found)",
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
        renderer,
        profileSource,
        resumeName: record.name,
      });
      return { success: true, pdfPath: outputPath };
    }

    const { resumeId: baseResumeId } =
      await getConfiguredRxResumeBaseResumeId();
    if (!baseResumeId) {
      throw new Error(
        "Base resume not configured. Please select a base resume from your Reactive Resume account in Settings.",
      );
    }
    const baseResume = await getRxResume(baseResumeId);
    if (!baseResume.data || typeof baseResume.data !== "object") {
      throw new Error("Reactive Resume base resume is empty or invalid.");
    }

    let preparedResume: Awaited<
      ReturnType<typeof prepareTailoredResumeForPdf>
    > | null = null;
    try {
      preparedResume = await prepareTailoredResumeForPdf({
        resumeData: baseResume.data,
        mode: baseResume.mode,
        tailoredContent,
        jobDescription,
        selectedProjectIds,
        jobId,
        tracerLinks: {
          enabled: Boolean(options?.tracerLinksEnabled),
          requestOrigin: options?.requestOrigin ?? null,
          companyName: options?.tracerCompanyName ?? null,
        },
      });
    } catch (err) {
      logger.warn("Resume tailoring step failed during PDF generation", {
        jobId,
        error: err,
      });
      throw err;
    }

    if (renderer === "latex") {
      await renderResumePdf({
        preparedResume,
        outputPath,
        jobId,
      });
    } else {
      await renderRxResumePdf({
        preparedResume,
        outputPath,
        jobId,
      });
    }

    logger.info("PDF generated successfully", { jobId, outputPath, renderer });
    return { success: true, pdfPath: outputPath };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    logger.error("PDF generation failed", { jobId, renderer, error });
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
