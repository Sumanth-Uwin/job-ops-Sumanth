/**
 * Keeps search_matches in sync with saved searches. The pure matching rules
 * live in ./saved-search-matcher; this module does the I/O.
 */

import { logger } from "@infra/logger";
import { sanitizeUnknown } from "@infra/sanitize";
import * as searchMatchesRepo from "@server/repositories/search-matches";
import type { SavedSearch } from "@shared/types";
import { matchesSavedSearch } from "./saved-search-matcher";

const REMATCH_PAGE_SIZE = 500;

/**
 * Recompute every match row for one saved search against all existing jobs
 * and replace its old rows atomically. Used to backfill a new search and to
 * re-match after an edit. Returns the number of matching jobs written.
 */
export async function rematchSavedSearch(search: SavedSearch): Promise<number> {
  const matchedJobIds: string[] = [];
  let afterId: string | null = null;
  let scanned = 0;

  while (true) {
    const page = await searchMatchesRepo.listMatchableJobsPage({
      afterId,
      limit: REMATCH_PAGE_SIZE,
    });
    for (const job of page) {
      if (matchesSavedSearch(job, search)) matchedJobIds.push(job.id);
    }
    scanned += page.length;
    if (page.length < REMATCH_PAGE_SIZE) break;
    afterId = page[page.length - 1].id;
  }

  const written = await searchMatchesRepo.replaceSearchMatchesForSearch(
    search.id,
    matchedJobIds,
  );
  logger.info("Saved search re-matched", {
    savedSearchId: search.id,
    jobsScanned: scanned,
    matchRows: written,
  });
  return written;
}

/**
 * Like rematchSavedSearch, but never throws: a failed backfill is logged so
 * the caller's own write (create/update) still succeeds.
 */
export async function tryRematchSavedSearch(
  search: SavedSearch,
): Promise<number | null> {
  try {
    return await rematchSavedSearch(search);
  } catch (error) {
    logger.error("Saved search re-match failed", {
      savedSearchId: search.id,
      error: sanitizeUnknown(error),
    });
    return null;
  }
}
