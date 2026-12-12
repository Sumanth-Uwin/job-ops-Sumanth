import type { PipelineConfig } from "@shared/types";
import type { ScoredJob } from "./types";

export function selectJobsStep(args: {
  scoredJobs: ScoredJob[];
  mergedConfig: PipelineConfig;
  // Ids of jobs matched by an enabled saved search. Null means there are no
  // enabled saved searches, so every scored job is a candidate as before.
  matchedJobIds?: ReadonlySet<string> | null;
}): ScoredJob[] {
  const matchedJobIds = args.matchedJobIds;
  return args.scoredJobs
    .filter((job) => matchedJobIds == null || matchedJobIds.has(job.id))
    .filter(
      (job) =>
        (job.suitabilityScore ?? 0) >= args.mergedConfig.minSuitabilityScore,
    )
    .sort(
      (left, right) =>
        (right.suitabilityScore ?? 0) - (left.suitabilityScore ?? 0),
    )
    .slice(0, args.mergedConfig.topN);
}
