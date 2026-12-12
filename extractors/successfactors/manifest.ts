import type {
  ExtractorManifest,
  TargetOutcome,
} from "@shared/types/extractors";
import type { CreateJobInput } from "@shared/types/jobs";
import type { SuccessFactorsFailure } from "./src/run";
import { parseSuccessFactorsEntries, runSuccessFactors } from "./src/run";

export const manifest: ExtractorManifest = {
  id: "successfactors",
  displayName: "SAP SuccessFactors career sites",
  providesSources: ["successfactors"],
  async run(context) {
    const entries = parseSuccessFactorsEntries(
      context.settings.successfactorsWatchlist,
    );
    const jobs: CreateJobInput[] = [];
    const targetOutcomes: TargetOutcome[] = [];
    const terms = context.searchTerms?.length ? context.searchTerms : [""];

    for (const entry of entries) {
      if (context.shouldCancel?.()) break;

      const seen = new Set<string>();
      let failure: SuccessFactorsFailure | undefined;
      let error: string | undefined;
      let count = 0;

      for (const term of terms) {
        if (context.shouldCancel?.()) break;
        const result = await runSuccessFactors({
          careerUrl: entry.careerUrl,
          companyName: entry.companyName,
          query: term || undefined,
          shouldCancel: context.shouldCancel,
        });

        for (const job of result.jobs) {
          const key = job.sourceJobId ?? job.jobUrl;
          if (seen.has(key)) continue;
          seen.add(key);
          jobs.push(job);
          count += 1;
        }
        if (!result.success) {
          failure = result.failure ?? "error";
          error = result.error;
          break;
        }
      }

      targetOutcomes.push({
        company: entry.companyName,
        platform: "successfactors",
        status: failure ?? (count > 0 ? "ok" : "empty"),
        jobCount: count,
        error,
        careersUrl: entry.careerUrl,
      });
    }

    return { success: true, jobs, targetOutcomes };
  },
};

export default manifest;
