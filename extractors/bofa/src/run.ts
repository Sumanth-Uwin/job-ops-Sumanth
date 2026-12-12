// Reads Bank of America Canada job listings from the public careers search
// servlet. The endpoint returns JSON with totalMatches and jobsList. No login,
// no key and no browser are needed. A 403 or 429 is reported as blocked, and
// is never worked around.

import type { CreateJobInput } from "@shared/types/jobs";

export type BofaFailure = "blocked" | "error";

export interface RunBofaOptions {
  country?: string;
  countryFilter?: string | null;
  maxJobs?: number;
  rows?: number;
  delayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  shouldCancel?: () => boolean;
}

export interface BofaResult {
  success: boolean;
  jobs: CreateJobInput[];
  error?: string;
  failure?: BofaFailure;
}

export const BOFA_SOURCE = "bofa";
export const BOFA_BASE_URL = "https://careers.bankofamerica.com";
export const BOFA_SEARCH_PATH = "/services/jobssearchservlet";
export const BOFA_CAREERS_URL = `${BOFA_BASE_URL}/en-us/job-search?country=Canada`;

const DEFAULT_COUNTRY = "Canada";
const DEFAULT_MAX_JOBS = 200;
// Largest value the site accepted in testing (10, 25, 50, 100 all returned the
// full result set). The servlet ignores rows values above its page limit.
const DEFAULT_ROWS = 50;
const DEFAULT_DELAY_MS = 1000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function buildBofaSearchUrl(args: {
  country?: string;
  start: number;
  rows: number;
}): string {
  const params = new URLSearchParams({
    search: "jobsByCountry",
    country: args.country ?? DEFAULT_COUNTRY,
    start: String(args.start),
    rows: String(args.rows),
  });
  return `${BOFA_BASE_URL}${BOFA_SEARCH_PATH}?${params.toString()}`;
}

// Converts MM/DD/YYYY to YYYY-MM-DD. Returns undefined for anything else.
export function parseBofaDate(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return undefined;
  const [, month, day, year] = match;
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  return `${year}-${month}-${day}`;
}

// Joins a jcrURL such as /en-us/job-detail/{id}/{slug} to the careers base.
// Only https URLs on the careers host are accepted.
export function absoluteBofaJobUrl(jcrURL: unknown): string | undefined {
  if (typeof jcrURL !== "string" || !jcrURL.trim()) return undefined;
  let url: URL;
  try {
    url = new URL(jcrURL.trim(), BOFA_BASE_URL);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "careers.bankofamerica.com"
  ) {
    return undefined;
  }
  return url.toString();
}

function text(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number") return String(value);
  return undefined;
}

function locationOf(job: Record<string, unknown>): string | undefined {
  const fromLocationString = text(job.locationString);
  if (fromLocationString) return fromLocationString;
  const joined = [job.city, job.state, job.country]
    .map(text)
    .filter(Boolean)
    .join(", ");
  return joined || undefined;
}

// Maps one job to CreateJobInput. Rows without a title or URL are skipped.
// Rows whose country is not the wanted one are skipped too, in case the server
// ignores the country filter.
export function normalizeBofaJob(
  job: Record<string, unknown>,
  countryFilter: string | null = DEFAULT_COUNTRY,
): CreateJobInput | null {
  if (countryFilter) {
    const country = text(job.country);
    if (!country || country.toLowerCase() !== countryFilter.toLowerCase()) {
      return null;
    }
  }

  const title = text(job.postingTitle);
  const jobUrl = absoluteBofaJobUrl(job.jcrURL);
  if (!title || !jobUrl) return null;

  return {
    // "bofa" becomes a valid JobSource once shared/src/extractors/index.ts lists it.
    source: BOFA_SOURCE,
    sourceJobId: text(job.jobRequisitionId) ?? null,
    title,
    employer: "Bank of America",
    jobUrl,
    applicationLink: jobUrl,
    location: locationOf(job) ?? null,
    datePosted: parseBofaDate(job.postedDate) ?? null,
  };
}

export interface BofaPage {
  totalMatches: number;
  jobsList: Array<Record<string, unknown>>;
}

// Parses a search response. Anything that is not the expected JSON shape,
// including an HTML challenge page, throws.
export function parseBofaPage(raw: string): BofaPage {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error("Bank of America returned a non-JSON response");
  }
  if (!body || typeof body !== "object") {
    throw new Error("Unexpected Bank of America response shape");
  }
  const { totalMatches, jobsList } = body as {
    totalMatches?: unknown;
    jobsList?: unknown;
  };
  if (typeof totalMatches !== "number") {
    throw new Error("Unexpected Bank of America response shape");
  }
  // jobsList is null when start is past the end of the results.
  const list = Array.isArray(jobsList)
    ? (jobsList as Array<Record<string, unknown>>)
    : [];
  return { totalMatches, jobsList: list };
}

export async function runBofa(
  options: RunBofaOptions = {},
): Promise<BofaResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const maxJobs = options.maxJobs ?? DEFAULT_MAX_JOBS;
  const rows = options.rows ?? DEFAULT_ROWS;
  const country = options.country ?? DEFAULT_COUNTRY;
  const countryFilter =
    options.countryFilter === undefined ? country : options.countryFilter;

  const jobs: CreateJobInput[] = [];
  const seen = new Set<string>();
  const seenRaw = new Set<string>();
  let requests = 0;
  let start = 0;

  try {
    while (jobs.length < maxJobs) {
      if (options.shouldCancel?.()) return { success: true, jobs };
      if (requests > 0 && delayMs > 0) await sleep(delayMs);
      requests += 1;

      const response = await fetchImpl(
        buildBofaSearchUrl({ country, start, rows }),
        {
          headers: {
            accept: "application/json",
            "user-agent": USER_AGENT,
          },
        },
      );

      if (!response.ok) {
        const blocked = response.status === 403 || response.status === 429;
        return {
          success: false,
          jobs,
          error: `Bank of America returned ${response.status}`,
          failure: blocked ? "blocked" : "error",
        };
      }

      const page = parseBofaPage(await response.text());
      if (page.jobsList.length === 0) break;

      // Rows already seen on an earlier page. If a whole page is repeats, the
      // server ignored start, so stop instead of looping.
      let newRows = 0;
      for (const raw of page.jobsList) {
        const rawKey = text(raw.jobRequisitionId) ?? text(raw.jcrURL);
        if (rawKey && !seenRaw.has(rawKey)) {
          seenRaw.add(rawKey);
          newRows += 1;
        }
        const job = normalizeBofaJob(raw, countryFilter);
        const key = job ? (job.sourceJobId ?? job.jobUrl) : null;
        if (!job || !key || seen.has(key)) continue;
        seen.add(key);
        jobs.push(job);
        if (jobs.length >= maxJobs) break;
      }
      if (newRows === 0) break;

      start += rows;
      if (start >= page.totalMatches) break;
    }
    return { success: true, jobs };
  } catch (error) {
    return {
      success: false,
      jobs,
      error:
        error instanceof Error
          ? error.message
          : "Unknown Bank of America error",
      failure: "error",
    };
  }
}
