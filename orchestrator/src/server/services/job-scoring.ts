import * as settingsRepo from "@server/repositories/settings";
import { normalizeCountryKey } from "@shared/location-support";
import type { Job } from "@shared/types";
import { listResumeMatchesForJob } from "./resume-recommendation";
import * as visaSponsors from "./visa-sponsors";

type JobScoringEnhancements = {
  sponsorMatchScore: number;
  sponsorMatchNames?: string;
  recommendedResumeId?: string;
  recommendedResumeName?: string;
  recommendedResumeScore?: number;
  resumeMatches?: Job["resumeMatches"];
};

export type ResolveJobScoringEnhancementsOptions = {
  /**
   * When true (default), each resume match is re-scored by the LLM (one call
   * per resume). Pass false for bulk scoring to use the deterministic
   * resume-vs-job heuristic only.
   */
  useAi?: boolean;
};

export async function resolveJobScoringEnhancements(
  job: Job,
  options?: ResolveJobScoringEnhancementsOptions,
): Promise<JobScoringEnhancements> {
  const useAi = options?.useAi ?? true;
  const selectedCountry = normalizeCountryKey(
    (await settingsRepo.getSetting("jobspyCountryIndeed")) ?? "",
  );
  const shouldRunSponsorMatching = selectedCountry !== "canada";

  let sponsorMatchScore = 0;
  let sponsorMatchNames: string | undefined;

  if (shouldRunSponsorMatching && job.employer) {
    const sponsorResults = await visaSponsors.searchSponsors(job.employer, {
      limit: 10,
      minScore: 50,
    });

    const summary = visaSponsors.calculateSponsorMatchSummary(sponsorResults);
    sponsorMatchScore = summary.sponsorMatchScore;
    sponsorMatchNames = summary.sponsorMatchNames ?? undefined;
  }

  const resumeMatches = await listResumeMatchesForJob(job, { useAi });
  const recommendedResume = resumeMatches[0] ?? null;

  return {
    sponsorMatchScore,
    sponsorMatchNames,
    recommendedResumeId: recommendedResume?.resumeId,
    recommendedResumeName: recommendedResume?.resumeName,
    recommendedResumeScore: recommendedResume?.score,
    resumeMatches,
  };
}
