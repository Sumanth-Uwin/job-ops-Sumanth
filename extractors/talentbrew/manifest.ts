import type {
  ExtractorManifest,
  TargetOutcome,
} from "@shared/types/extractors";
import { parseTalentBrewEntries, runTalentBrew } from "./src/run";

export const manifest: ExtractorManifest = {
  id: "talentbrew",
  displayName: "TalentBrew career sites",
  providesSources: ["talentbrew"],
  async run(context) {
    const entries = parseTalentBrewEntries(
      context.settings.talentbrewWatchlist,
    );
    const jobs: Awaited<ReturnType<typeof runTalentBrew>>["jobs"] = [];
    const targetOutcomes: TargetOutcome[] = [];

    for (const entry of entries) {
      if (context.shouldCancel?.()) break;

      const result = await runTalentBrew({
        careerUrl: entry.careerUrl,
        companyName: entry.companyName,
        searchTerms: context.searchTerms,
        shouldCancel: context.shouldCancel,
      });

      jobs.push(...result.jobs);
      targetOutcomes.push({
        company: entry.companyName,
        platform: "talentbrew",
        status: result.success
          ? result.jobs.length > 0
            ? "ok"
            : "empty"
          : (result.failure ?? "error"),
        jobCount: result.jobs.length,
        error: result.success ? undefined : result.error,
        careersUrl: entry.careerUrl,
      });
    }

    return { success: true, jobs, targetOutcomes };
  },
};

export default manifest;
