import { logger } from "@infra/logger";
import * as jobsRepo from "@server/repositories/jobs";
import * as savedSearchesRepo from "@server/repositories/saved-searches";
import * as searchMatchesRepo from "@server/repositories/search-matches";
import { matchSavedSearches } from "@server/services/saved-search-matcher";

/**
 * Writes search_matches rows for newly imported jobs against the enabled
 * saved searches. Runs after import, so only new jobs are matched.
 */
export async function matchSavedSearchesStep(args: {
  newJobIds: string[];
}): Promise<{ matchRows: number }> {
  if (args.newJobIds.length === 0) return { matchRows: 0 };

  const searches = await savedSearchesRepo.listEnabledSavedSearches();
  if (searches.length === 0) return { matchRows: 0 };

  const jobs = await jobsRepo.getJobsByIds(args.newJobIds);
  const rows = jobs.flatMap((job) =>
    matchSavedSearches(job, searches).map((savedSearchId) => ({
      jobId: job.id,
      savedSearchId,
    })),
  );

  const matchRows = await searchMatchesRepo.insertSearchMatches(rows);
  logger.info("Saved search matching complete", {
    newJobs: jobs.length,
    searches: searches.length,
    matchRows,
  });
  return { matchRows };
}
