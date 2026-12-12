import { logger } from "@infra/logger";
import { sanitizeUnknown } from "@infra/sanitize";
import { getExtractorRegistry } from "@server/extractors/registry";
import { getAllJobUrls } from "@server/repositories/jobs";
import * as settingsRepo from "@server/repositories/settings";
import * as watchlistRepo from "@server/repositories/watchlist";
import {
  readApifyEnv,
  runApifyFallback,
} from "@server/services/apify-fallback";
import {
  formatCoverageSummary,
  writeCoverageReport,
} from "@server/services/coverage-report";
import { asyncPool } from "@server/utils/async-pool";
import {
  formatCountryLabel,
  isSourceAllowedForCountry,
  normalizeCountryKey,
  SUPPORTED_COUNTRY_KEYS,
} from "@shared/location-support.js";
import { normalizeStringArray } from "@shared/normalize-string-array.js";
import {
  matchesRequestedCity,
  resolveSearchCities,
  shouldApplyStrictCityFilter,
} from "@shared/search-cities.js";
import type {
  CreateJobInput,
  PipelineConfig,
  TargetOutcome,
} from "@shared/types";
import { type CrawlSource, progressHelpers, updateProgress } from "../progress";

const DISCOVERY_CONCURRENCY = 3;

/** Default per-extractor time limit: 20 minutes. */
export const DEFAULT_EXTRACTOR_TIMEOUT_MS = 20 * 60 * 1000;
const CANCEL_POLL_INTERVAL_MS = 1000;

/**
 * Per-extractor time limit. Override with PIPELINE_EXTRACTOR_TIMEOUT_MINUTES
 * (positive number; fractions allowed). Invalid values use the default.
 */
export function resolveExtractorTimeoutMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.PIPELINE_EXTRACTOR_TIMEOUT_MINUTES?.trim();
  if (!raw) return DEFAULT_EXTRACTOR_TIMEOUT_MS;
  const minutes = Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    logger.warn("Ignoring invalid PIPELINE_EXTRACTOR_TIMEOUT_MINUTES", {
      value: raw,
    });
    return DEFAULT_EXTRACTOR_TIMEOUT_MS;
  }
  return Math.round(minutes * 60 * 1000);
}

function formatDuration(ms: number): string {
  if (ms >= 60_000) return `${Math.round(ms / 60_000)} min`;
  if (ms >= 1000) return `${Math.round(ms / 1000)}s`;
  return `${ms}ms`;
}

class ExtractorStoppedError extends Error {
  constructor(
    message: string,
    readonly reason: "timeout" | "cancelled",
  ) {
    super(message);
    this.name = "ExtractorStoppedError";
  }
}

/**
 * Wait for an extractor run, but stop waiting when it exceeds `timeoutMs` or
 * the pipeline is cancelled. The extractor promise cannot be killed, so it is
 * left to settle in the background (its result is ignored); `onAbandon` lets
 * the caller tell it to stop cooperatively and drop late progress events.
 */
async function awaitExtractorRun<T>(args: {
  run: Promise<T>;
  label: string;
  timeoutMs: number;
  shouldCancel?: () => boolean;
  onAbandon: () => void;
}): Promise<T> {
  const { run, label, timeoutMs, shouldCancel, onAbandon } = args;
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  let pollHandle: ReturnType<typeof setInterval> | undefined;

  const stopped = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(
        new ExtractorStoppedError(
          `timed out after ${formatDuration(timeoutMs)}`,
          "timeout",
        ),
      );
    }, timeoutMs);
    if (shouldCancel) {
      pollHandle = setInterval(() => {
        if (shouldCancel()) {
          reject(new ExtractorStoppedError("cancelled", "cancelled"));
        }
      }, CANCEL_POLL_INTERVAL_MS);
    }
  });

  try {
    return await Promise.race([run, stopped]);
  } catch (error) {
    if (error instanceof ExtractorStoppedError) {
      onAbandon();
      // Swallow the late outcome of the abandoned run.
      run.catch((lateError) => {
        logger.debug("Abandoned extractor run settled with an error", {
          extractor: label,
          error: sanitizeUnknown(lateError),
        });
      });
    }
    throw error;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    if (pollHandle) clearInterval(pollHandle);
  }
}

type DiscoveryTaskResult = {
  discoveredJobs: CreateJobInput[];
  sourceErrors: string[];
  targetOutcomes?: TargetOutcome[];
};

// Writes the per-target coverage report. A failure here is logged and never
// stops the run.
async function recordCoverage(outcomes: TargetOutcome[]): Promise<void> {
  if (outcomes.length === 0) return;
  try {
    const { path, report } = await writeCoverageReport(outcomes);
    logger.info("Coverage report written", {
      path,
      summary: formatCoverageSummary(report),
    });
  } catch (error) {
    logger.warn("Could not write coverage report", {
      error: sanitizeUnknown(error),
    });
  }
}

type DiscoverySourceTask = {
  source: CrawlSource;
  termsTotal?: number;
  detail: string;
  run: () => Promise<DiscoveryTaskResult>;
};

function parseBlockedCompanyKeywords(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return normalizeStringArray(
      parsed.filter((value): value is string => typeof value === "string"),
    );
  } catch {
    return [];
  }
}

function isBlockedEmployer(
  employer: string | null | undefined,
  blockedKeywordsLowerCase: string[],
): boolean {
  if (!employer) return false;
  if (blockedKeywordsLowerCase.length === 0) return false;
  const normalizedEmployer = employer.toLowerCase();
  return blockedKeywordsLowerCase.some((keyword) =>
    normalizedEmployer.includes(keyword),
  );
}

function filterJobsByRequestedCities(args: {
  jobs: CreateJobInput[];
  selectedCountry: string;
  requestedCities: string[];
}): CreateJobInput[] {
  const { jobs, selectedCountry, requestedCities } = args;
  if (requestedCities.length === 0) return jobs;

  return jobs.filter((job) =>
    requestedCities.some((requestedCity) => {
      const strict = shouldApplyStrictCityFilter(
        requestedCity,
        selectedCountry,
      );
      if (!strict) return true;
      return matchesRequestedCity(job.location, requestedCity);
    }),
  );
}

const GENERIC_REMOTE_LOCATION_PATTERNS = [
  /\bremote\b/,
  /\banywhere\b/,
  /\bworldwide\b/,
  /\bglobal\b/,
  /\bdistributed\b/,
];

const COUNTRY_LOCATION_HINTS: Record<string, string[]> = {
  canada: ["canada"],
  "united states": ["united states", "usa", "u s a", "us", "u s"],
  "united kingdom": [
    "united kingdom",
    "uk",
    "u k",
    "england",
    "scotland",
    "wales",
    "northern ireland",
  ],
};

function normalizeLocationForCountryMatch(
  value: string | null | undefined,
): string {
  return (
    value
      ?.trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim() ?? ""
  );
}

function getCountryLocationHints(country: string): string[] {
  const normalizedCountry = normalizeCountryKey(country);
  const explicitHints = COUNTRY_LOCATION_HINTS[normalizedCountry] ?? [];
  const formattedLabel = formatCountryLabel(normalizedCountry);

  return Array.from(
    new Set(
      [normalizedCountry, formattedLabel.toLowerCase(), ...explicitHints]
        .map((value) => normalizeLocationForCountryMatch(value))
        .filter(Boolean),
    ),
  );
}

function locationMatchesSelectedCountry(
  job: CreateJobInput,
  selectedCountry: string,
): boolean {
  const normalizedLocation = normalizeLocationForCountryMatch(job.location);
  if (!normalizedLocation) return true;

  const selectedCountryKey = normalizeCountryKey(selectedCountry);
  const selectedCountryHints = getCountryLocationHints(selectedCountryKey);

  // Explicit match for selected country → include
  if (selectedCountryHints.some((hint) => normalizedLocation.includes(hint))) {
    return true;
  }

  // Explicit match for a DIFFERENT country → exclude (takes priority over generic remote)
  const matchedOtherCountry = SUPPORTED_COUNTRY_KEYS.some((countryKey) => {
    const normalizedCountryKey = normalizeCountryKey(countryKey);
    if (normalizedCountryKey === selectedCountryKey) return false;
    return getCountryLocationHints(normalizedCountryKey).some((hint) =>
      normalizedLocation.includes(hint),
    );
  });
  if (matchedOtherCountry) return false;

  // Generic remote/anywhere/worldwide — location doesn't specify a country → include
  if (
    GENERIC_REMOTE_LOCATION_PATTERNS.some((pattern) =>
      pattern.test(normalizedLocation),
    )
  ) {
    return true;
  }

  // Unknown location → include (be permissive)
  return true;
}

function filterJobsBySelectedCountry(args: {
  jobs: CreateJobInput[];
  selectedCountry: string;
}): CreateJobInput[] {
  const { jobs, selectedCountry } = args;
  return jobs.filter((job) =>
    locationMatchesSelectedCountry(job, selectedCountry),
  );
}

export async function discoverJobsStep(args: {
  mergedConfig: PipelineConfig;
  shouldCancel?: () => boolean;
  /** Per-extractor time limit; defaults to resolveExtractorTimeoutMs(). */
  extractorTimeoutMs?: number;
}): Promise<{
  discoveredJobs: CreateJobInput[];
  sourceErrors: string[];
}> {
  logger.info("Running discovery step");

  const discoveredJobs: CreateJobInput[] = [];
  const sourceErrors: string[] = [];
  const targetOutcomes: TargetOutcome[] = [];

  // Rebuild the company settings from the watchlist first, so each run uses
  // the current list.
  try {
    await watchlistRepo.syncWatchlistSettings();
  } catch (error) {
    // Keep the last synced settings rather than failing the whole run.
    logger.warn("Could not sync company list before discovery", {
      error: sanitizeUnknown(error),
    });
  }

  const settings = await settingsRepo.getAllSettings();
  const registry = await getExtractorRegistry();
  const extractorTimeoutMs =
    args.extractorTimeoutMs ?? resolveExtractorTimeoutMs();

  const searchTermsSetting = settings.searchTerms;
  let searchTerms: string[] = [];

  if (searchTermsSetting) {
    searchTerms = JSON.parse(searchTermsSetting) as string[];
  } else {
    const defaultSearchTermsEnv =
      process.env.JOBSPY_SEARCH_TERMS || "web developer";
    searchTerms = defaultSearchTermsEnv
      .split("|")
      .map((term) => term.trim())
      .filter(Boolean);
  }

  const selectedCountry = normalizeCountryKey(
    settings.jobspyCountryIndeed ??
      settings.searchCities ??
      settings.jobspyLocation ??
      "united kingdom",
  );
  const compatibleSources = args.mergedConfig.sources.filter((source) =>
    isSourceAllowedForCountry(source, selectedCountry),
  );
  let existingJobUrlsPromise: Promise<string[]> | null = null;
  const getExistingJobUrls = (): Promise<string[]> => {
    if (!existingJobUrlsPromise) {
      existingJobUrlsPromise = getAllJobUrls();
    }
    return existingJobUrlsPromise;
  };
  const skippedSources = args.mergedConfig.sources.filter(
    (source) => !compatibleSources.includes(source),
  );

  if (skippedSources.length > 0) {
    logger.info("Skipping incompatible sources for selected country", {
      step: "discover-jobs",
      country: selectedCountry,
      countryLabel: formatCountryLabel(selectedCountry),
      requestedSources: args.mergedConfig.sources,
      skippedSources,
    });
  }

  if (args.mergedConfig.sources.length > 0 && compatibleSources.length === 0) {
    throw new Error(
      `No compatible sources for selected country: ${formatCountryLabel(selectedCountry)}`,
    );
  }

  const groupedByManifest = new Map<
    string,
    { sources: string[]; detail: string; termsTotal?: number }
  >();

  for (const source of compatibleSources) {
    const manifest = registry.manifestBySource.get(source);
    if (!manifest) {
      sourceErrors.push(`${source}: extractor manifest not registered`);
      continue;
    }

    const existing = groupedByManifest.get(manifest.id);
    if (existing) {
      existing.sources.push(source);
      continue;
    }

    groupedByManifest.set(manifest.id, {
      sources: [source],
      termsTotal: searchTerms.length,
      detail: `${manifest.displayName}: fetching jobs...`,
    });
  }

  const sourceTasks: DiscoverySourceTask[] = [];

  for (const [manifestId, grouped] of groupedByManifest) {
    const manifest = registry.manifests.get(manifestId);
    if (!manifest) continue;

    sourceTasks.push({
      source: grouped.sources.join(", "),
      termsTotal: grouped.termsTotal,
      detail:
        grouped.sources.length > 1
          ? `${manifest.displayName}: ${grouped.sources.join(", ")}...`
          : grouped.detail,
      run: async () => {
        const filteredSettings = Object.fromEntries(
          Object.entries(settings).filter(
            ([, value]) =>
              typeof value === "string" || typeof value === "undefined",
          ),
        ) as Record<string, string | undefined>;

        // Set once we stop waiting (timeout/cancel): tells a cooperative
        // extractor to stop and drops its late progress events.
        let abandoned = false;
        const label = manifest.displayName || manifest.id;
        const runPromise = manifest.run({
          source: grouped.sources[0],
          selectedSources: grouped.sources,
          settings: filteredSettings,
          searchTerms,
          selectedCountry,
          getExistingJobUrls,
          shouldCancel: () => abandoned || (args.shouldCancel?.() ?? false),
          onProgress: (event) => {
            if (abandoned) return;
            progressHelpers.crawlingUpdate({
              source: grouped.sources.join(", "),
              termsProcessed: event.termsProcessed,
              termsTotal: event.termsTotal,
              listPagesProcessed: event.listPagesProcessed,
              listPagesTotal: event.listPagesTotal,
              jobCardsFound: event.jobCardsFound,
              jobPagesEnqueued: event.jobPagesEnqueued,
              jobPagesSkipped: event.jobPagesSkipped,
              jobPagesProcessed: event.jobPagesProcessed,
              phase: event.phase,
              currentUrl: event.currentUrl,
            });

            if (event.detail) {
              updateProgress({
                step: "crawling",
                detail: event.detail,
              });
            }
          },
        });

        let result: Awaited<typeof runPromise>;
        try {
          result = await awaitExtractorRun({
            run: runPromise,
            label,
            timeoutMs: extractorTimeoutMs,
            shouldCancel: args.shouldCancel,
            onAbandon: () => {
              abandoned = true;
            },
          });
        } catch (error) {
          if (!(error instanceof ExtractorStoppedError)) throw error;
          if (error.reason === "timeout") {
            logger.warn("Extractor timed out; continuing without it", {
              extractor: label,
              sources: grouped.sources,
              timeoutMs: extractorTimeoutMs,
            });
          }
          return {
            discoveredJobs: [],
            sourceErrors: [
              `${label}: ${error.message} (sources: ${grouped.sources.join(",")})`,
            ],
            targetOutcomes: [],
          };
        }

        if (!result.success) {
          return {
            discoveredJobs: [],
            sourceErrors: [
              `${manifest.displayName || manifest.id}: ${result.error ?? "unknown error"} (sources: ${grouped.sources.join(",")})`,
            ],
            targetOutcomes: result.targetOutcomes ?? [],
          };
        }

        return {
          discoveredJobs: result.jobs,
          sourceErrors: [],
          targetOutcomes: result.targetOutcomes ?? [],
        };
      },
    });
  }

  const totalSources = sourceTasks.length;
  let completedSources = 0;

  progressHelpers.startCrawling(totalSources);

  if (args.shouldCancel?.()) {
    return { discoveredJobs, sourceErrors };
  }

  const sourceResults = await asyncPool({
    items: sourceTasks,
    concurrency: DISCOVERY_CONCURRENCY,
    shouldStop: args.shouldCancel,
    onTaskStarted: (sourceTask) => {
      progressHelpers.startSource(
        sourceTask.source,
        completedSources,
        totalSources,
        {
          termsTotal: sourceTask.termsTotal,
          detail: sourceTask.detail,
        },
      );
    },
    onTaskSettled: () => {
      completedSources += 1;
      progressHelpers.completeSource(completedSources, totalSources);
    },
    task: async (sourceTask) => {
      try {
        return await sourceTask.run();
      } catch (error) {
        logger.warn("Discovery source task failed", {
          sourceTask: sourceTask.source,
          error: sanitizeUnknown(error),
        });

        return {
          discoveredJobs: [],
          sourceErrors: [
            `${sourceTask.source}: ${error instanceof Error ? error.message : "unknown error"}`,
          ],
        };
      }
    },
  });

  for (const sourceResult of sourceResults) {
    discoveredJobs.push(...sourceResult.discoveredJobs);
    sourceErrors.push(...sourceResult.sourceErrors);
    targetOutcomes.push(...(sourceResult.targetOutcomes ?? []));
  }

  // Apify runs only on targets the free extractors could not read. It is off
  // unless APIFY_FALLBACK_ENABLED=true and APIFY_TOKEN is set.
  const fallback = await runApifyFallback({
    outcomes: targetOutcomes,
    env: readApifyEnv(),
    shouldCancel: args.shouldCancel,
  });
  discoveredJobs.push(...fallback.jobs);
  targetOutcomes.push(...fallback.outcomes);
  sourceErrors.push(...fallback.errors);

  await recordCoverage(targetOutcomes);

  const requestedCities = resolveSearchCities({
    single: settings.searchCities ?? settings.jobspyLocation,
  });
  const cityFilteredJobs = filterJobsByRequestedCities({
    jobs: discoveredJobs,
    selectedCountry,
    requestedCities,
  });
  const cityFilteredOutCount = discoveredJobs.length - cityFilteredJobs.length;

  if (cityFilteredOutCount > 0) {
    logger.info("Dropped discovered jobs that did not match requested cities", {
      step: "discover-jobs",
      droppedCount: cityFilteredOutCount,
      requestedCities,
      selectedCountry,
    });
  }

  const countryFilteredJobs = filterJobsBySelectedCountry({
    jobs: cityFilteredJobs,
    selectedCountry,
  });
  const countryFilteredOutCount =
    cityFilteredJobs.length - countryFilteredJobs.length;

  if (countryFilteredOutCount > 0) {
    logger.info(
      "Dropped discovered jobs that clearly mismatched selected country",
      {
        step: "discover-jobs",
        droppedCount: countryFilteredOutCount,
        selectedCountry,
        selectedCountryLabel: formatCountryLabel(selectedCountry),
      },
    );
  }

  const blockedCompanyKeywords = parseBlockedCompanyKeywords(
    settings.blockedCompanyKeywords,
  );
  const blockedKeywordsLowerCase = blockedCompanyKeywords.map((value) =>
    value.toLowerCase(),
  );
  const filteredDiscoveredJobs = countryFilteredJobs.filter(
    (job) => !isBlockedEmployer(job.employer, blockedKeywordsLowerCase),
  );
  const droppedCount =
    countryFilteredJobs.length - filteredDiscoveredJobs.length;

  if (droppedCount > 0) {
    const blockedCompanyKeywordsPreview = blockedCompanyKeywords.slice(0, 10);
    const blockedCompanyKeywordsTruncated =
      blockedCompanyKeywordsPreview.length < blockedCompanyKeywords.length;

    logger.info("Dropped discovered jobs matching blocked company keywords", {
      step: "discover-jobs",
      droppedCount,
      blockedKeywordCount: blockedCompanyKeywords.length,
      blockedCompanyKeywordsPreview,
      blockedCompanyKeywordsTruncated,
    });

    logger.debug("Full blocked company keywords used for filtering", {
      step: "discover-jobs",
      blockedCompanyKeywords,
    });
  }

  if (args.shouldCancel?.()) {
    return { discoveredJobs: filteredDiscoveredJobs, sourceErrors };
  }

  if (filteredDiscoveredJobs.length === 0 && sourceErrors.length > 0) {
    throw new Error(`All sources failed: ${sourceErrors.join("; ")}`);
  }

  if (sourceErrors.length > 0) {
    logger.warn("Some discovery sources failed", { sourceErrors });
  }

  progressHelpers.crawlingComplete(filteredDiscoveredJobs.length);

  return { discoveredJobs: filteredDiscoveredJobs, sourceErrors };
}
