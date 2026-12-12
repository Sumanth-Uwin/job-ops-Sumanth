import type { ResumeProfile } from "@shared/types";
import { getStoredLatexProfile } from "./local-profile";
import { getJobById } from "@server/repositories/jobs";
import { getLatexResumeRecord, listLatexResumeRecords } from "@server/repositories/latex-resumes";
import { listResumeMatchesForJob } from "./resume-recommendation";
import { parseLatexToProfile } from "./latex-parser";

/**
 * Get the base resume profile from the configured LaTeX resume source.
 *
 * @param forceRefresh Ignored — LaTeX profiles are loaded fresh on each call.
 * @param jobId Optional job id to select a job-specific resume via resume matching.
 * @throws Error if no LaTeX profile is configured.
 */
export async function getProfile(forceRefresh = false, jobId?: string): Promise<ResumeProfile> {
  void forceRefresh;

  let bestRecord = null;

  if (jobId) {
    const job = await getJobById(jobId);
    if (job) {
      const matches = await listResumeMatchesForJob(job);
      if (matches.length > 0) {
        bestRecord = await getLatexResumeRecord(matches[0].resumeId);
      }
    }
  }

  if (!bestRecord) {
    const allRecords = await listLatexResumeRecords();
    if (allRecords.length > 0) {
      bestRecord = await getLatexResumeRecord(allRecords[0].id);
    }
  }

  if (bestRecord) {
    return parseLatexToProfile(bestRecord.files);
  }

  const storedLatexProfile = await getStoredLatexProfile();
  if (!storedLatexProfile?.profile) {
    throw new Error(
      "Local LaTeX profile is not configured. Upload and save a LaTeX resume first.",
    );
  }

  return storedLatexProfile.profile;
}

/**
 * Get the person's name from the profile.
 */
export async function getPersonName(): Promise<string> {
  const profile = await getProfile();
  return profile?.basics?.name || "Resume";
}

/**
 * Clear the profile cache. No-op since LaTeX profiles are loaded fresh.
 */
export function clearProfileCache(): void {
  // No-op: LaTeX profiles are not cached at this layer.
}
