import { isCanadianLocation } from "@shared/location/canada";
import type { CreateJobInput } from "@shared/types/jobs";
import { createPacedJsonFetcher, HttpError } from "../../ats-boards/src/http";

// Workday rate-limits clients that look like scripts. Send what the careers
// page itself sends, and space requests out.
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DEFAULT_MIN_INTERVAL_MS = 2_500;
const DEFAULT_MAX_RETRIES = 4;

export type WorkdayProgressEvent =
  | {
      type: "page_start";
      pageIndex: number;
      totalCollected: number;
      careerUrl: string;
    }
  | {
      type: "page_complete";
      pageIndex: number;
      jobsOnPage: number;
      totalCollected: number;
      careerUrl: string;
    };

export interface RunWorkdayOptions {
  careerUrl: string;
  companyName: string;
  searchTerms?: string[];
  maxJobs?: number;
  onProgress?: (event: WorkdayProgressEvent) => void;
  shouldCancel?: () => boolean;
  fetchImpl?: typeof fetch;
  // Test hooks: shorten pacing and backoff.
  minIntervalMs?: number;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface WorkdayResult {
  success: boolean;
  jobs: CreateJobInput[];
  error?: string;
  // "blocked" when the site refused us (429 or 403), otherwise "error".
  failure?: "blocked" | "error";
}

interface WorkdayJob {
  title?: string;
  bulletFields?: string[];
  subtitles?: Array<{ instances?: Array<{ text?: string }> }>;
  externalPath?: string;
  locationsText?: string;
  postedOn?: string;
}

interface WorkdayFacetValue {
  descriptor?: string;
  id?: string;
  count?: number;
  facetParameter?: string;
  values?: WorkdayFacetValue[];
}

interface WorkdayFacet {
  facetParameter?: string;
  descriptor?: string;
  values?: WorkdayFacetValue[];
}

interface WorkdaySearchResponse {
  jobPostings?: WorkdayJob[];
  total?: number;
  facets?: WorkdayFacet[];
}

export interface CanadaFacet {
  facetParameter: string;
  id: string;
}

// Finds the "Canada" value in Workday's facets. Facets can be nested (a
// location group holding a country facet), so walk the tree. A facet whose
// parameter names a country is preferred over a city or region facet.
export function findCanadaFacet(
  facets: readonly WorkdayFacet[] | undefined,
): CanadaFacet | null {
  const found: CanadaFacet[] = [];

  const walk = (parameter: string, values: readonly WorkdayFacetValue[]) => {
    for (const value of values) {
      if (value.facetParameter && value.values) {
        walk(value.facetParameter, value.values);
        continue;
      }
      if (value.id && /^canada$/i.test(value.descriptor?.trim() ?? "")) {
        found.push({ facetParameter: parameter, id: value.id });
      }
    }
  };

  for (const facet of facets ?? []) {
    if (facet.facetParameter && facet.values) {
      walk(facet.facetParameter, facet.values);
    }
  }

  return (
    found.find((f) => /country/i.test(f.facetParameter)) ?? found.at(0) ?? null
  );
}

function parseWorkdayBaseUrl(careerUrl: string): {
  apiBase: string;
  siteUrl: string;
  tenant: string;
  site: string;
} | null {
  // Matches: https://{tenant}.wd{N}.myworkdayjobs.com/en-US/{site}
  // or: https://{tenant}.wd{N}.myworkdayjobs.com/{site}
  const match = careerUrl.match(
    /https?:\/\/([^.]+)\.wd\d+\.myworkdayjobs\.com(?:\/[a-z]{2}-[A-Z]{2})?\/([^/?#]+)/,
  );
  if (!match) return null;

  const [, tenant, site] = match;
  const origin = new URL(careerUrl).origin;
  return {
    apiBase: `${origin}/wday/cxs/${tenant}/${site}`,
    siteUrl: `${origin}/${site}`,
    tenant,
    site,
  };
}

function extractLocation(job: WorkdayJob): string | undefined {
  if (job.locationsText?.trim()) return job.locationsText.trim();
  if (!job.subtitles || job.subtitles.length < 2) return undefined;
  const locationSubtitle = job.subtitles[1];
  if (!locationSubtitle?.instances?.length) return undefined;
  return (
    locationSubtitle.instances
      .map((i) => i.text)
      .filter(Boolean)
      .join(", ") || undefined
  );
}

function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function daysAgo(now: Date, days: number): Date {
  const date = new Date(now);
  date.setDate(date.getDate() - days);
  return date;
}

// postedOn reads "Posted Today", "Posted Yesterday" or "Posted 3 Days Ago".
// "Posted 30+ Days Ago" is treated as 30 days, a lower bound.
export function parseWorkdayPostedOn(
  postedOn: string | undefined,
  now: Date = new Date(),
): string | undefined {
  const text = postedOn?.toLowerCase().trim() ?? "";
  if (!text) return undefined;
  if (text.includes("today")) return toIsoDate(now);
  if (text.includes("yesterday")) return toIsoDate(daysAgo(now, 1));
  const match = text.match(/(\d+)\+?\s+days?\s+ago/);
  if (match) return toIsoDate(daysAgo(now, Number(match[1])));
  return undefined;
}

function extractDatePosted(job: WorkdayJob): string | undefined {
  return parseWorkdayPostedOn(job.postedOn);
}

function mapWorkdayJob(
  job: WorkdayJob,
  siteUrl: string,
  companyName: string,
): CreateJobInput | null {
  if (!job.title || !job.externalPath) return null;

  const jobUrl = `${siteUrl}${job.externalPath}`;

  return {
    source: "workday",
    sourceJobId: job.externalPath.replace(/^\//, ""),
    title: job.title,
    employer: companyName,
    jobUrl,
    applicationLink: jobUrl,
    location: extractLocation(job),
    datePosted: extractDatePosted(job),
    jobDescription: job.bulletFields?.join("\n") || undefined,
  };
}

export async function runWorkday(
  options: RunWorkdayOptions,
): Promise<WorkdayResult> {
  const maxJobs = options.maxJobs ?? 200;

  const parsed = parseWorkdayBaseUrl(options.careerUrl);
  if (!parsed) {
    return {
      success: false,
      jobs: [],
      error: `Invalid Workday career URL: ${options.careerUrl}. Expected format: https://{company}.wd{N}.myworkdayjobs.com/{site}`,
    };
  }

  const { apiBase, siteUrl } = parsed;
  const origin = new URL(options.careerUrl).origin;
  const fetchJson = createPacedJsonFetcher({
    fetchImpl: options.fetchImpl,
    minIntervalMs: options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS,
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    sleep: options.sleep,
  });

  const search = (body: Record<string, unknown>) =>
    fetchJson(`${apiBase}/jobs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept-Language": "en-US",
        "User-Agent": BROWSER_USER_AGENT,
        Origin: origin,
        Referer: siteUrl,
      },
      body: JSON.stringify(body),
    }) as Promise<WorkdaySearchResponse>;

  const jobs: CreateJobInput[] = [];
  const seen = new Set<string>();

  try {
    // One small probe reads the facets so every later page can ask Workday
    // for Canadian jobs only. Fewer pages means fewer 429s, and jobs listed
    // as "N Locations" can be kept because Workday already filtered them.
    const probe = await search({
      appliedFacets: {},
      limit: 1,
      offset: 0,
      searchText: "",
    });
    const canada = findCanadaFacet(probe.facets);
    const appliedFacets = canada
      ? { [canada.facetParameter]: [canada.id] }
      : {};

    const searchTerms =
      options.searchTerms && options.searchTerms.length > 0
        ? options.searchTerms
        : [""];

    for (const searchTerm of searchTerms) {
      if (options.shouldCancel?.()) return { success: true, jobs };

      let offset = 0;
      const limit = 20;

      while (jobs.length < maxJobs) {
        if (options.shouldCancel?.()) return { success: true, jobs };

        const pageIndex = Math.floor(offset / limit) + 1;
        options.onProgress?.({
          type: "page_start",
          pageIndex,
          totalCollected: jobs.length,
          careerUrl: options.careerUrl,
        });

        const data = await search({
          appliedFacets,
          limit,
          offset,
          searchText: searchTerm || "",
        });
        const postings = data.jobPostings ?? [];

        if (postings.length === 0) break;

        let jobsOnPage = 0;
        for (const posting of postings) {
          const mapped = mapWorkdayJob(posting, siteUrl, options.companyName);
          if (!mapped) continue;

          // With the Canada facet applied, Workday has already filtered, so
          // rows such as "3 Locations" are kept. Without it, fall back to
          // reading the location text.
          if (!canada && !isCanadianLocation(mapped.location ?? "")) continue;

          const dedupeKey = mapped.sourceJobId || mapped.jobUrl;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);

          jobs.push(mapped);
          jobsOnPage++;

          if (jobs.length >= maxJobs) break;
        }

        options.onProgress?.({
          type: "page_complete",
          pageIndex,
          jobsOnPage,
          totalCollected: jobs.length,
          careerUrl: options.careerUrl,
        });

        if (postings.length < limit) break;
        offset += limit;
      }
    }

    return { success: true, jobs };
  } catch (error) {
    if (error instanceof HttpError) {
      // Partial results are kept; the caller saves them and marks the run "blocked".
      const blocked = error.status === 429 || error.status === 403;
      return {
        success: false,
        jobs,
        error: `Workday API returned ${error.status} for ${options.careerUrl}`,
        failure: blocked ? "blocked" : "error",
      };
    }
    const message =
      error instanceof Error
        ? error.message
        : "Unexpected error while scraping Workday career site.";
    return { success: false, jobs, error: message };
  }
}
