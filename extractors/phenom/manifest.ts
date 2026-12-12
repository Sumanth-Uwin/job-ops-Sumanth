import type {
  ExtractorManifest,
  TargetOutcome,
} from "@shared/types/extractors";
import { parsePhenomEntries, runPhenom } from "./src/run";

export const manifest: ExtractorManifest = {
  id: "phenom",
  displayName: "Phenom career sites",
  providesSources: ["phenom"],
  async run(context) {
    const entries = parsePhenomEntries(context.settings.phenomWatchlist);
    const jobs: Awaited<ReturnType<typeof runPhenom>>["jobs"] = [];
    const targetOutcomes: TargetOutcome[] = [];

    for (const entry of entries) {
      if (context.shouldCancel?.()) break;

      const result = await runPhenom({
        careerUrl: entry.careerUrl,
        companyName: entry.companyName,
        searchTerms: context.searchTerms,
        shouldCancel: context.shouldCancel,
      });

      jobs.push(...result.jobs);
      targetOutcomes.push({
        company: entry.companyName,
        platform: "phenom",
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
