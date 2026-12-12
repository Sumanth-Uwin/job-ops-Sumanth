// Reads job lists from Phenom People career sites. These sites load results
// from a public JSON endpoint (POST {origin}/widgets). No login, no key, and no
// browser are needed. A 403 or 429 is reported as blocked, and never worked
// around.

import type { CreateJobInput } from "@shared/types/jobs";

export type PhenomFailure = "blocked" | "error";

export interface PhenomEntry {
  companyName: string;
  careerUrl: string;
}

export interface RunPhenomOptions {
  careerUrl: string;
  companyName: string;
  searchTerms?: string[];
  // Keep only jobs in this country. Defaults to Canada, the target market.
  countryFilter?: string | null;
  maxJobs?: number;
  pageSize?: number;
  delayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  shouldCancel?: () => boolean;
}

export interface PhenomResult {
  success: boolean;
  jobs: CreateJobInput[];
  error?: string;
  failure?: PhenomFailure;
}

const DEFAULT_COUNTRY_FILTER = "Canada";
const DEFAULT_MAX_JOBS = 200;
const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_DELAY_MS = 1000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) JobOps-phenom/1.0 (personal job search)";

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// Reads the origin, country and language from a career URL. For example,
// https://jobs.rbc.com/ca/en/search-results gives ca and en. A URL without a
// country or language segment falls back to us and en.
export function phenomSite(
  careerUrl: string,
): { origin: string; country: string; lang: string } | null {
  let url: URL;
  try {
    url = new URL(careerUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const segments = url.pathname.split("/").filter(Boolean);
  const isCode = (value: string | undefined) =>
    !!value && /^[a-z]{2}$/i.test(value);
  const country = isCode(segments[0]) ? segments[0].toLowerCase() : "us";
  const lang = isCode(segments[1]) ? segments[1].toLowerCase() : "en";
  return { origin: url.origin, country, lang };
}

export function buildSearchBody(args: {
  country: string;
  lang: string;
  from: number;
  size: number;
  keywords?: string;
  countryFilter?: string | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    lang: `${args.lang}_${args.country}`,
    deviceType: "desktop",
    country: args.country,
    pageName: "search-results",
    ddoKey: "refineSearch",
    sortBy: "",
    subsearch: "",
    from: args.from,
    jobs: true,
    counts: true,
    all_fields: ["category", "country", "state", "city", "type"],
    size: args.size,
    clearAll: false,
    jdsource: "facets",
    isSliderEnable: false,
    pageNumber: Math.floor(args.from / args.size),
    locationData: {},
  };
  if (args.keywords) body.keywords = args.keywords;
  if (args.countryFilter) {
    body.selected_fields = { country: [args.countryFilter] };
  }
  return body;
}

function text(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number") return String(value);
  return undefined;
}

// Maps one Phenom job to our format. Jobs without a title, job ID or apply
// link are skipped, because the user could not act on them.
export function normalizePhenomJob(
  job: Record<string, unknown>,
  companyName: string,
): CreateJobInput | null {
  const title = text(job.title);
  const jobId = text(job.jobId) ?? text(job.reqId);
  const applyUrl = text(job.applyUrl);
  if (!title || !jobId || !applyUrl) return null;

  const location =
    text(job.location) ??
    text(job.cityStateCountry) ??
    [job.city, job.state, job.country].map(text).filter(Boolean).join(", ");
  const postedDate = text(job.postedDate);

  return {
    source: "phenom",
    sourceJobId: jobId,
    title,
    employer: companyName,
    jobUrl: applyUrl,
    applicationLink: applyUrl,
    location: location || undefined,
    datePosted:
      postedDate && /^\d{4}-\d{2}-\d{2}/.test(postedDate)
        ? postedDate.slice(0, 10)
        : undefined,
    jobDescription: text(job.descriptionTeaser),
  };
}

export async function runPhenom(options: RunPhenomOptions): Promise<PhenomResult> {
  const site = phenomSite(options.careerUrl);
  if (!site) {
    return {
      success: false,
      jobs: [],
      error: `Invalid Phenom career URL: ${options.careerUrl}`,
      failure: "error",
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const maxJobs = options.maxJobs ?? DEFAULT_MAX_JOBS;
  const size = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const countryFilter =
    options.countryFilter === undefined
      ? DEFAULT_COUNTRY_FILTER
      : options.countryFilter;
  const terms = options.searchTerms?.length ? options.searchTerms : [""];

  const jobs: CreateJobInput[] = [];
  const seen = new Set<string>();
  let requests = 0;

  try {
    for (const term of terms) {
      let from = 0;
      while (jobs.length < maxJobs) {
        if (options.shouldCancel?.()) return { success: true, jobs };
        if (requests > 0 && delayMs > 0) await sleep(delayMs);
        requests += 1;

        const response = await fetchImpl(`${site.origin}/widgets`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            "user-agent": USER_AGENT,
          },
          body: JSON.stringify(
            buildSearchBody({
              country: site.country,
              lang: site.lang,
              from,
              size,
              keywords: term || undefined,
              countryFilter,
            }),
          ),
        });

        if (!response.ok) {
          const blocked = response.status === 403 || response.status === 429;
          return {
            success: false,
            jobs,
            error: `Phenom returned ${response.status} for ${options.careerUrl}`,
            failure: blocked ? "blocked" : "error",
          };
        }

        const body = (await response.json()) as {
          refineSearch?: { totalHits?: number; data?: { jobs?: unknown } };
        };
        const search = body.refineSearch;
        if (!search || !Array.isArray(search.data?.jobs)) {
          return {
            success: false,
            jobs,
            error: `Unexpected Phenom response for ${options.careerUrl}`,
            failure: "error",
          };
        }

        const page = search.data.jobs as Array<Record<string, unknown>>;
        for (const raw of page) {
          const job = normalizePhenomJob(raw, options.companyName);
          if (!job || seen.has(job.sourceJobId ?? job.jobUrl)) continue;
          seen.add(job.sourceJobId ?? job.jobUrl);
          jobs.push(job);
          if (jobs.length >= maxJobs) break;
        }

        from += size;
        if (page.length < size) break;
        if (typeof search.totalHits === "number" && from >= search.totalHits) {
          break;
        }
      }
    }
    return { success: true, jobs };
  } catch (error) {
    return {
      success: false,
      jobs,
      error: error instanceof Error ? error.message : "Unknown Phenom error",
      failure: "error",
    };
  }
}

// Reads the company list the orchestrator passes in settings.
export function parsePhenomEntries(raw: string | undefined): PhenomEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (row): row is PhenomEntry =>
        !!row &&
        typeof row.companyName === "string" &&
        typeof row.careerUrl === "string",
    );
  } catch {
    return [];
  }
}
