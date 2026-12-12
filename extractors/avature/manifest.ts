import type {
  ExtractorManifest,
  TargetOutcome,
} from "@shared/types/extractors";
import { parseAvatureEntries, runAvature } from "./src/run";

export const manifest: ExtractorManifest = {
  id: "avature",
  displayName: "Avature career sites",
  providesSources: ["avature"],
  async run(context) {
    const entries = parseAvatureEntries(context.settings.avatureWatchlist);
    const jobs: Awaited<ReturnType<typeof runAvature>>["jobs"] = [];
    const targetOutcomes: TargetOutcome[] = [];

    for (const entry of entries) {
      if (context.shouldCancel?.()) break;

      const result = await runAvature({
        careerUrl: entry.careerUrl,
        companyName: entry.companyName,
        shouldCancel: context.shouldCancel,
      });

      jobs.push(...result.jobs);
      targetOutcomes.push({
        company: entry.companyName,
        platform: "avature",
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
