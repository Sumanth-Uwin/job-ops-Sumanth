// Reads job lists from SAP SuccessFactors career sites (first target:
// jobs.scotiabank.com). The search page is server-rendered HTML, so no browser,
// login, or API token is needed. A 403, 429, or challenge page is reported as
// blocked, and never worked around.

import type { CreateJobInput } from "@shared/types/jobs";
import { JSDOM } from "jsdom";

export type SuccessFactorsFailure = "blocked" | "error";

export interface SuccessFactorsEntry {
  companyName: string;
  careerUrl: string;
}

export interface RunSuccessFactorsOptions {
  careerUrl: string;
  companyName: string;
  query?: string;
  // Restricts results to this location. Defaults to Canada, the target market.
  // Pass null to disable the filter.
  locationSearch?: string | null;
  maxJobs?: number;
  delayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  shouldCancel?: () => boolean;
}

export interface SuccessFactorsResult {
  success: boolean;
  jobs: CreateJobInput[];
  error?: string;
  failure?: SuccessFactorsFailure;
}

export interface ParsedJobRow {
  jobId: string;
  title: string;
  jobUrl: string;
  location?: string;
  postedDate?: string;
}

export interface ParsedSearchPage {
  rows: ParsedJobRow[];
  total: number | null;
}

export class SuccessFactorsPageError extends Error {
  constructor(
    message: string,
    readonly failure: SuccessFactorsFailure,
  ) {
    super(message);
    this.name = "SuccessFactorsPageError";
  }
}

const DEFAULT_LOCATION = "Canada";
const DEFAULT_MAX_JOBS = 200;
const DEFAULT_DELAY_MS = 1000;
// SuccessFactors shows 25 results per page, and paging uses startrow=N.
export const SUCCESSFACTORS_PAGE_SIZE = 25;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const TOTAL_PATTERN =
  /Results\s+\d[\d,]*\s*(?:to|–|-)\s*\d[\d,]*\s+of\s+(\d[\d,]*)/i;
const CHALLENGE_PATTERN =
  /captcha|access denied|request blocked|verify you are (a )?human/i;
const EMPTY_PATTERN = /no (matching )?(results|jobs)|0 results/i;
const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const clean = (value: string | null | undefined): string | undefined => {
  const collapsed = value?.replace(/\s+/g, " ").trim();
  return collapsed || undefined;
};

// Returns the origin (for example https://jobs.scotiabank.com), or null for a
// URL that is not http(s).
export function successFactorsOrigin(careerUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(careerUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return url.origin;
}

export function buildSearchUrl(args: {
  origin: string;
  startRow: number;
  query?: string;
  locationSearch?: string | null;
}): string {
  const url = new URL("/search/", args.origin);
  url.searchParams.set("q", args.query ?? "");
  if (args.locationSearch) {
    url.searchParams.set("locationsearch", args.locationSearch);
  }
  url.searchParams.set("startrow", String(args.startRow));
  return url.toString();
}

// Converts "Nov 27, 2026" to "2026-11-27". Returns undefined for anything else.
export function parseDisplayDate(
  raw: string | null | undefined,
): string | undefined {
  const match = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(
    clean(raw) ?? "",
  );
  if (!match) return undefined;
  const month = MONTHS[match[1].toLowerCase()];
  const day = Number(match[2]);
  if (!month || day < 1 || day > 31) return undefined;
  return `${match[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Reads the job ID from a link such as /job/{Title}-{City}-{Prov}/{jobId}/.
export function extractJobId(href: string): string | undefined {
  const match = /\/job\/[^/]+\/(\d+)\/?(?:[?#]|$)/.exec(href);
  return match?.[1];
}

export function parseTotal(text: string): number | null {
  const match = TOTAL_PATTERN.exec(text);
  if (!match) return null;
  const total = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(total) ? total : null;
}

// Parses one search results page. Only the desktop table rows are read. The
// mobile duplicates (inside .visible-phone) are skipped. Throws
// SuccessFactorsPageError when the HTML is not a results page.
export function parseSearchPage(
  html: string,
  pageUrl: string,
): ParsedSearchPage {
  const dom = new JSDOM(html, { url: pageUrl });
  const doc = dom.window.document;
  const bodyText = doc.body?.textContent ?? "";
  const table = doc.querySelector("table#searchresults");
  const total = parseTotal(
    `${table?.getAttribute("aria-label") ?? ""} ${bodyText}`,
  );

  if (!table) {
    if (CHALLENGE_PATTERN.test(bodyText)) {
      throw new SuccessFactorsPageError(
        `SuccessFactors served a challenge page for ${pageUrl}`,
        "blocked",
      );
    }
    if (EMPTY_PATTERN.test(bodyText)) return { rows: [], total: 0 };
    throw new SuccessFactorsPageError(
      `Unexpected SuccessFactors page for ${pageUrl}: no results table`,
      "error",
    );
  }

  const rows: ParsedJobRow[] = [];
  const seen = new Set<string>();
  const links = doc.querySelectorAll(
    "table#searchresults tr.data-row a.jobTitle-link",
  );
  for (const link of Array.from(links)) {
    if (link.closest(".visible-phone")) continue;
    const href = link.getAttribute("href") ?? "";
    const jobId = extractJobId(href);
    const title = clean(link.textContent);
    if (!jobId || !title || seen.has(jobId)) continue;
    seen.add(jobId);

    const row = link.closest("tr");
    rows.push({
      jobId,
      title,
      jobUrl: new URL(href, pageUrl).toString(),
      location: clean(
        row?.querySelector("td.colLocation span.jobLocation")?.textContent,
      ),
      postedDate: parseDisplayDate(
        row?.querySelector("td.colDate")?.textContent,
      ),
    });
  }
  return { rows, total };
}

// Maps one parsed row to our job format.
export function normalizeSuccessFactorsRow(
  row: ParsedJobRow,
  companyName: string,
): CreateJobInput {
  return {
    source: "successfactors",
    sourceJobId: row.jobId,
    title: row.title,
    employer: companyName,
    jobUrl: row.jobUrl,
    applicationLink: row.jobUrl,
    location: row.location,
    datePosted: row.postedDate,
  };
}

// Reads all pages of one company's search results. Stops when the total is
// reached, a page is empty or short, or maxJobs is reached.
export async function runSuccessFactors(
  options: RunSuccessFactorsOptions,
): Promise<SuccessFactorsResult> {
  const origin = successFactorsOrigin(options.careerUrl);
  if (!origin) {
    return {
      success: false,
      jobs: [],
      error: `Invalid SuccessFactors career URL: ${options.careerUrl}`,
      failure: "error",
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const maxJobs = options.maxJobs ?? DEFAULT_MAX_JOBS;
  const locationSearch =
    options.locationSearch === undefined
      ? DEFAULT_LOCATION
      : options.locationSearch;

  const jobs: CreateJobInput[] = [];
  const seen = new Set<string>();
  let requests = 0;
  let startRow = 0;
  let total: number | null = null;

  try {
    while (jobs.length < maxJobs) {
      if (options.shouldCancel?.()) break;
      if (requests > 0 && delayMs > 0) await sleep(delayMs);
      requests += 1;

      const url = buildSearchUrl({
        origin,
        startRow,
        query: options.query,
        locationSearch,
      });
      const response = await fetchImpl(url, {
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml",
          "accept-language": "en-CA,en;q=0.9",
        },
      });

      if (response.status === 403 || response.status === 429) {
        return {
          success: false,
          jobs,
          error: `SuccessFactors returned ${response.status} for ${options.careerUrl}`,
          failure: "blocked",
        };
      }
      if (!response.ok) {
        return {
          success: false,
          jobs,
          error: `SuccessFactors returned ${response.status} for ${options.careerUrl}`,
          failure: "error",
        };
      }

      const page = parseSearchPage(await response.text(), url);
      total = page.total ?? total;
      if (page.rows.length === 0) break;

      for (const row of page.rows) {
        if (seen.has(row.jobId)) continue;
        seen.add(row.jobId);
        jobs.push(normalizeSuccessFactorsRow(row, options.companyName));
        if (jobs.length >= maxJobs) break;
      }

      startRow += SUCCESSFACTORS_PAGE_SIZE;
      if (total !== null && startRow >= total) break;
      if (page.rows.length < SUCCESSFACTORS_PAGE_SIZE) break;
    }
    return { success: true, jobs };
  } catch (error) {
    if (error instanceof SuccessFactorsPageError) {
      return {
        success: false,
        jobs,
        error: error.message,
        failure: error.failure,
      };
    }
    return {
      success: false,
      jobs,
      error:
        error instanceof Error ? error.message : "Unknown SuccessFactors error",
      failure: "error",
    };
  }
}

// Reads the company list the orchestrator passes in settings.
export function parseSuccessFactorsEntries(
  raw: string | undefined,
): SuccessFactorsEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (row): row is SuccessFactorsEntry =>
        !!row &&
        typeof row.companyName === "string" &&
        typeof row.careerUrl === "string",
    );
  } catch {
    return [];
  }
}
