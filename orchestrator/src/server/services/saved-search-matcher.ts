/**
 * Pure matching of jobs against saved searches. No I/O, so it is easy to test.
 *
 * Rules (a search matches when every criterion it sets is satisfied):
 * - Location: if provinces or cities are set, the job must be in one of them,
 *   or be remote when remoteOk is true. If neither is set and remoteOk is
 *   true, only remote jobs match. If none of these are set, any location matches.
 * - Categories: at least one category appears in the job's function or title.
 * - Keywords: at least one keyword appears in the title or description.
 * - Exclude words: none may appear in the title or description.
 * Terms match whole words only, ignoring case.
 */

import { findCanadianProvinceCodes } from "@shared/location/canada";
import type { SavedSearch } from "@shared/types";

export type SavedSearchCriteria = Pick<
  SavedSearch,
  | "provinces"
  | "cities"
  | "remoteOk"
  | "categories"
  | "keywords"
  | "excludeWords"
>;

export type MatchableJob = {
  title: string;
  location: string | null;
  jobDescription: string | null;
  jobFunction: string | null;
  isRemote: boolean | null;
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, (char) => `\\${char}`);
}

function containsTerm(haystack: string, term: string): boolean {
  const needle = term.trim();
  if (!needle) return false;
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegex(needle)}(?![\\p{L}\\p{N}])`,
    "iu",
  );
  return pattern.test(haystack);
}

function isRemoteJob(job: MatchableJob): boolean {
  return job.isRemote === true || /\bremote\b/i.test(job.location ?? "");
}

function matchesLocation(
  job: MatchableJob,
  search: SavedSearchCriteria,
): boolean {
  const hasPlaces = search.provinces.length > 0 || search.cities.length > 0;
  const remote = isRemoteJob(job);

  if (!hasPlaces) {
    return search.remoteOk ? remote : true;
  }
  if (remote && search.remoteOk) return true;

  const location = job.location ?? "";
  const provinceHit =
    search.provinces.length > 0 &&
    findCanadianProvinceCodes(location).some((code) =>
      search.provinces.includes(code),
    );
  const cityHit = search.cities.some((city) => containsTerm(location, city));
  return provinceHit || cityHit;
}

export function matchesSavedSearch(
  job: MatchableJob,
  search: SavedSearchCriteria,
): boolean {
  const body = `${job.title}\n${job.jobDescription ?? ""}`;
  const functionAndTitle = `${job.jobFunction ?? ""}\n${job.title}`;

  if (search.excludeWords.some((word) => containsTerm(body, word))) {
    return false;
  }
  if (!matchesLocation(job, search)) return false;
  if (
    search.categories.length > 0 &&
    !search.categories.some((category) =>
      containsTerm(functionAndTitle, category),
    )
  ) {
    return false;
  }
  if (
    search.keywords.length > 0 &&
    !search.keywords.some((keyword) => containsTerm(body, keyword))
  ) {
    return false;
  }
  return true;
}

/** Returns the ids of the searches the job matches, in input order. */
export function matchSavedSearches<
  T extends SavedSearchCriteria & { id: string },
>(job: MatchableJob, searches: readonly T[]): string[] {
  return searches
    .filter((search) => matchesSavedSearch(job, search))
    .map((search) => search.id);
}
