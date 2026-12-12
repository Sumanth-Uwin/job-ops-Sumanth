// Reads job lists from TalentBrew (Radancy) career sites such as jobs.citi.com.
// The search results endpoint (GET {origin}/search-jobs/results) returns JSON
// whose "results" field is an HTML fragment. Each job row carries data-job-id.
// No login, no token and no browser are used. A 403 or 429 is reported as
// blocked and never worked around.

import type { CreateJobInput } from "@shared/types/jobs";

export type TalentBrewFailure = "blocked" | "error";

export interface TalentBrewEntry {
  companyName: string;
  careerUrl: string;
}

export interface TalentBrewRow {
  jobId: string;
  title?: string;
  href?: string;
  location?: string;
  datePosted?: string;
}

export interface TalentBrewFragment {
  totalResults?: number;
  totalPages?: number;
  rows: TalentBrewRow[];
}

export interface RunTalentBrewOptions {
  careerUrl: string;
  companyName: string;
  searchTerms?: string[];
  // Location sent as the Location parameter. Defaults to Canada.
  location?: string | null;
  maxJobs?: number;
  pageSize?: number;
  delayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  shouldCancel?: () => boolean;
}

export interface TalentBrewResult {
  success: boolean;
  jobs: CreateJobInput[];
  error?: string;
  failure?: TalentBrewFailure;
}

const DEFAULT_LOCATION = "Canada";
const DEFAULT_MAX_JOBS = 200;
// Unverified: the largest accepted RecordsPerPage has not been confirmed live.
const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_DELAY_MS = 1000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// Returns the origin of a TalentBrew career URL, or null when the URL is invalid.
export function talentbrewOrigin(careerUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(careerUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return url.origin;
}

export function buildResultsUrl(args: {
  origin: string;
  currentPage: number;
  recordsPerPage: number;
  keywords?: string;
  location?: string | null;
}): string {
  const params = new URLSearchParams({
    CurrentPage: String(args.currentPage),
    RecordsPerPage: String(args.recordsPerPage),
    Keywords: args.keywords ?? "",
    Location: args.location ?? "",
  });
  return `${args.origin}/search-jobs/results?${params.toString()}`;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function attr(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, "i").exec(tag);
  return match ? decodeEntities(match[1]) : undefined;
}

function toInt(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value.trim())) return undefined;
  return Number(value.trim());
}

// Reads a date as YYYY-MM-DD. Accepts ISO strings and common "Dec 1, 2026"
// style text. Anything else returns undefined.
export function parseTalentBrewDate(
  value: string | undefined,
): string | undefined {
  if (!value) return undefined;
  const text = value.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  if (iso) return iso[1];
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime()) || !/[A-Za-z]{3}|\d{4}/.test(text)) {
    return undefined;
  }
  return parsed.toISOString().slice(0, 10);
}

// Parses the HTML fragment from the results endpoint. Totals come from the
// section#search-results element. Each row starts at a data-job-id attribute
// and runs to the next one.
export function parseResultsFragment(html: string): TalentBrewFragment {
  const sectionTag = /<section\b[^>]*\bid\s*=\s*"search-results"[^>]*>/i.exec(
    html,
  );
  const sectionAttrs = sectionTag ? sectionTag[0] : "";

  const starts: Array<{ index: number; jobId: string }> = [];
  const idPattern = /data-job-id\s*=\s*"([^"]+)"/gi;
  let match: RegExpExecArray | null;
  while ((match = idPattern.exec(html)) !== null) {
    const jobId = decodeEntities(match[1]).trim();
    // Start at the opening "<" of the tag that carries the attribute.
    if (jobId)
      starts.push({ index: html.lastIndexOf("<", match.index), jobId });
  }

  const rows: TalentBrewRow[] = starts.map((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index : html.length;
    return parseRowChunk(start.jobId, html.slice(start.index, end));
  });

  return {
    totalResults: toInt(attr(sectionAttrs, "data-total-results")),
    totalPages: toInt(attr(sectionAttrs, "data-total-pages")),
    rows,
  };
}

function parseRowChunk(jobId: string, chunk: string): TalentBrewRow {
  // The first anchor that points at a job detail page holds the title and link.
  const anchor =
    /<a\b([^>]*)href\s*=\s*"([^"]*\/job\/[^"]*)"([^>]*)>([\s\S]*?)<\/a>/i.exec(
      chunk,
    );
  const href = anchor ? decodeEntities(anchor[2]) : undefined;
  const titleFromAttr = anchor ? attr(anchor[0], "title") : undefined;
  const title = (anchor ? stripTags(anchor[4]) : "") || titleFromAttr;

  const locationMatch =
    /<[^>]*class\s*=\s*"[^"]*job-location[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/i.exec(
      chunk,
    );
  const dateMatch =
    /<([^>]*class\s*=\s*"[^"]*job-date[^"]*"[^>]*)>([\s\S]*?)<\/[^>]+>/i.exec(
      chunk,
    );
  // A machine-readable datetime attribute wins over the displayed text.
  const datetime = dateMatch ? attr(dateMatch[1], "datetime") : undefined;
  const dateText = dateMatch ? stripTags(dateMatch[2]) : undefined;

  return {
    jobId,
    title: title || undefined,
    href,
    location: locationMatch
      ? stripTags(locationMatch[1]) || undefined
      : undefined,
    datePosted: datetime || dateText || undefined,
  };
}

// Maps one parsed row to CreateJobInput. Rows without a title, job ID or link
// are skipped, because the user could not act on them.
export function normalizeTalentBrewRow(
  row: TalentBrewRow,
  companyName: string,
  origin: string,
): CreateJobInput | null {
  if (!row.jobId || !row.title || !row.href) return null;
  let jobUrl: string;
  try {
    jobUrl = new URL(row.href, origin).toString();
  } catch {
    return null;
  }
  return {
    source: "talentbrew",
    sourceJobId: row.jobId,
    title: row.title,
    employer: companyName,
    jobUrl,
    applicationLink: jobUrl,
    location: row.location,
    datePosted: parseTalentBrewDate(row.datePosted),
  };
}

// Reads the company list the orchestrator passes in settings.
export function parseTalentBrewEntries(
  raw: string | undefined,
): TalentBrewEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (row): row is TalentBrewEntry =>
        !!row &&
        typeof row.companyName === "string" &&
        typeof row.careerUrl === "string",
    );
  } catch {
    return [];
  }
}

export async function runTalentBrew(
  options: RunTalentBrewOptions,
): Promise<TalentBrewResult> {
  const origin = talentbrewOrigin(options.careerUrl);
  if (!origin) {
    return {
      success: false,
      jobs: [],
      error: `Invalid TalentBrew career URL: ${options.careerUrl}`,
      failure: "error",
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const maxJobs = options.maxJobs ?? DEFAULT_MAX_JOBS;
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const location =
    options.location === undefined ? DEFAULT_LOCATION : options.location;
  const terms = options.searchTerms?.length ? options.searchTerms : [""];

  const jobs: CreateJobInput[] = [];
  const seen = new Set<string>();
  let requests = 0;

  try {
    for (const term of terms) {
      let page = 1;
      let totalPages: number | undefined;
      let totalResults: number | undefined;
      let seenForTerm = 0;

      while (jobs.length < maxJobs) {
        if (options.shouldCancel?.()) return { success: true, jobs };
        if (requests > 0 && delayMs > 0) await sleep(delayMs);
        requests += 1;

        const url = buildResultsUrl({
          origin,
          currentPage: page,
          recordsPerPage: pageSize,
          keywords: term || undefined,
          location,
        });
        const response = await fetchImpl(url, {
          method: "GET",
          headers: {
            accept: "application/json",
            "user-agent": USER_AGENT,
          },
        });

        if (!response.ok) {
          const blocked = response.status === 403 || response.status === 429;
          return {
            success: false,
            jobs,
            error: `TalentBrew returned ${response.status} for ${options.careerUrl}`,
            failure: blocked ? "blocked" : "error",
          };
        }

        const body = (await response.json().catch(() => null)) as {
          results?: unknown;
        } | null;
        if (!body || typeof body.results !== "string") {
          return {
            success: false,
            jobs,
            error: `Unexpected TalentBrew response for ${options.careerUrl}`,
            failure: "error",
          };
        }

        const fragment = parseResultsFragment(body.results);
        totalPages = fragment.totalPages ?? totalPages;
        totalResults = fragment.totalResults ?? totalResults;
        if (fragment.rows.length === 0) break;

        for (const row of fragment.rows) {
          const job = normalizeTalentBrewRow(row, options.companyName, origin);
          if (!job || seen.has(job.sourceJobId ?? job.jobUrl)) continue;
          seen.add(job.sourceJobId ?? job.jobUrl);
          jobs.push(job);
          seenForTerm += 1;
          if (jobs.length >= maxJobs) break;
        }

        if (totalPages !== undefined && page >= totalPages) break;
        if (totalResults !== undefined && seenForTerm >= totalResults) break;
        page += 1;
      }
    }
    return { success: true, jobs };
  } catch (error) {
    return {
      success: false,
      jobs,
      error:
        error instanceof Error ? error.message : "Unknown TalentBrew error",
      failure: "error",
    };
  }
}
