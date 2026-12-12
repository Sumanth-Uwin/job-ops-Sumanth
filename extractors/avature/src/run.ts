// Reads job lists from Avature career sites, such as emplois.bnc.ca.
//
// Two public pages are used, with no login, API key or browser:
// 1. The RSS feed (/SearchJobs/feed/?jobRecordsPerPage=20). It holds one page
//    of 20 jobs and ignores jobOffset, so it is read once.
// 2. The HTML search list (/SearchJobs/?jobRecordsPerPage=20&jobOffset=N).
//    This is the only paged source, so it fills the rest up to maxJobs.
//
// Apply links lead to a login gate and are never followed. A 403 or 429 is
// reported as blocked and never worked around.

import type { CreateJobInput } from "@shared/types/jobs";

export type AvatureFailure = "blocked" | "error";

export interface AvatureEntry {
  companyName: string;
  careerUrl: string;
}

export interface AvatureListItem {
  jobId: string;
  // The "<slug>/<jobId>" part of the detail link, reused to build the URL.
  jobPath: string;
  title: string;
  location?: string;
  pubDate?: string;
}

export interface AvatureSite {
  origin: string;
  // For example https://emplois.bnc.ca/en_CA/careers
  base: string;
}

export interface RunAvatureOptions {
  careerUrl: string;
  companyName: string;
  maxJobs?: number;
  pageSize?: number;
  delayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  shouldCancel?: () => boolean;
}

export interface AvatureResult {
  success: boolean;
  jobs: CreateJobInput[];
  error?: string;
  failure?: AvatureFailure;
}

const DEFAULT_LOCALE = "en_CA";
const DEFAULT_MAX_JOBS = 200;
const DEFAULT_PAGE_SIZE = 20;
const DEFAULT_DELAY_MS = 1000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

// Decodes entities in one pass, so "&amp;lt;" becomes "&lt;" and not "<".
export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

// Reads the origin and locale from a career URL. For example,
// https://emplois.bnc.ca/en_CA/careers gives en_CA. A URL without a locale
// segment falls back to en_CA. Detail links are always built on this locale,
// so the feed's locale-less links (which redirect to fr_CA) are not used.
export function avatureSite(careerUrl: string): AvatureSite | null {
  let url: URL;
  try {
    url = new URL(careerUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const first = url.pathname.split("/").filter(Boolean)[0];
  const locale =
    first && /^[a-z]{2}_[a-z]{2}$/i.test(first)
      ? `${first.slice(0, 2).toLowerCase()}_${first.slice(3).toUpperCase()}`
      : DEFAULT_LOCALE;
  return { origin: url.origin, base: `${url.origin}/${locale}/careers` };
}

export function feedUrl(base: string, pageSize = DEFAULT_PAGE_SIZE): string {
  return `${base}/SearchJobs/feed/?jobRecordsPerPage=${pageSize}`;
}

export function searchListUrl(
  base: string,
  offset: number,
  pageSize = DEFAULT_PAGE_SIZE,
): string {
  return `${base}/SearchJobs/?jobRecordsPerPage=${pageSize}&jobOffset=${offset}`;
}

// Pulls the "<slug>/<jobId>" path and numeric jobId out of a detail link, for
// example https://emplois.bnc.ca/careers/JobDetail/P7V38-Conseiller/35889.
// Returns null when the link has no numeric last segment.
export function jobPathFromLink(
  link: string,
): { jobId: string; jobPath: string } | null {
  const match = /\/JobDetail\/([^?#]+)/i.exec(link);
  if (!match) return null;
  const jobPath = match[1].replace(/\/+$/, "");
  const jobId = jobPath.split("/").pop() ?? "";
  if (!/^\d+$/.test(jobId)) return null;
  return { jobId, jobPath };
}

export function detailUrl(base: string, jobPath: string): string {
  return `${base}/JobDetail/${jobPath}`;
}

// Converts an RSS pubDate such as "Tue, 28 Apr 2026 00:00:00 +0000" to
// YYYY-MM-DD. The offset is explicit, so the result does not depend on the
// server's timezone.
export function isoDateFromPubDate(
  value: string | undefined,
): string | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return undefined;
  return new Date(ms).toISOString().slice(0, 10);
}

function xmlText(source: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(
    source,
  );
  if (!match) return undefined;
  const inner = match[1];
  const cdata = [...inner.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)]
    .map((part) => part[1])
    .join("");
  const value = (cdata || decodeEntities(inner)).trim();
  return value || undefined;
}

export function isRssDocument(body: string): boolean {
  return /^\s*(<\?xml[\s\S]*?\?>\s*)?<rss[\s>]/i.test(body);
}

// Reads the <item> entries of an RSS 2.0 feed. Items without a title or a
// numeric jobId are skipped, because the user could not act on them.
export function parseRssItems(xml: string): AvatureListItem[] {
  const items: AvatureListItem[] = [];
  for (const match of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)) {
    const body = match[1];
    const title = xmlText(body, "title");
    const parsed =
      [xmlText(body, "link"), xmlText(body, "guid")]
        .map((link) => (link ? jobPathFromLink(link) : null))
        .find((candidate) => candidate !== null) ?? null;
    if (!title || !parsed) continue;
    items.push({
      jobId: parsed.jobId,
      jobPath: parsed.jobPath,
      title,
      pubDate: xmlText(body, "pubDate"),
    });
  }
  return items;
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

// Reads the job rows of one HTML search-list page. Each row has an anchor with
// data-map="job-detail-link"; the first <td> is the location column.
// rowCount counts every job row, including rows that could not be parsed, so
// paging can tell a short page from a page that is mostly unparseable.
export function parseSearchRows(html: string): {
  items: AvatureListItem[];
  rowCount: number;
} {
  const items: AvatureListItem[] = [];
  let rowCount = 0;

  for (const row of html.split(/<tr[\s>]/i).slice(1)) {
    const anchor = [...row.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].find(
      (candidate) => /data-map="job-detail-link"/.test(candidate[1]),
    );
    if (!anchor) continue;
    rowCount += 1;

    const href = /href="([^"]+)"/.exec(anchor[1])?.[1];
    const parsed = href ? jobPathFromLink(decodeEntities(href)) : null;
    if (!parsed) continue;

    const title =
      stripTags(anchor[2]) ||
      decodeEntities(/title="([^"]*)"/.exec(anchor[1])?.[1] ?? "").trim();
    if (!title) continue;

    const locationCell = /<td\b[^>]*>([\s\S]*?)<\/td>/i.exec(row)?.[1];
    const location = locationCell ? stripTags(locationCell) : "";
    items.push({
      jobId: parsed.jobId,
      jobPath: parsed.jobPath,
      title,
      location: location || undefined,
    });
  }
  return { items, rowCount };
}

export function looksLikeChallenge(body: string): boolean {
  return /captcha|challenge-platform|cf-chl|access denied/i.test(body);
}

// Maps one parsed list item to CreateJobInput. The application link is the
// detail page, not the login gate behind Apply. No description is set, because
// none was verified.
export function normalizeAvatureItem(
  item: AvatureListItem,
  companyName: string,
  base: string,
): CreateJobInput {
  const jobUrl = detailUrl(base, item.jobPath);
  return {
    source: "avature",
    sourceJobId: item.jobId,
    title: item.title,
    employer: companyName,
    jobUrl,
    applicationLink: jobUrl,
    location: item.location,
    datePosted: isoDateFromPubDate(item.pubDate),
  };
}

function failureFor(
  response: Response,
  url: string,
): { error: string; failure: AvatureFailure } | null {
  if (response.ok) return null;
  const blocked = response.status === 403 || response.status === 429;
  return {
    error: `Avature returned ${response.status} for ${url}`,
    failure: blocked ? "blocked" : "error",
  };
}

export async function runAvature(
  options: RunAvatureOptions,
): Promise<AvatureResult> {
  const site = avatureSite(options.careerUrl);
  if (!site) {
    return {
      success: false,
      jobs: [],
      error: `Invalid Avature career URL: ${options.careerUrl}`,
      failure: "error",
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const maxJobs = options.maxJobs ?? DEFAULT_MAX_JOBS;
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;

  const jobs: CreateJobInput[] = [];
  const seen = new Set<string>();
  let requests = 0;

  const add = (items: AvatureListItem[]): number => {
    let added = 0;
    for (const item of items) {
      if (jobs.length >= maxJobs) break;
      if (seen.has(item.jobId)) continue;
      seen.add(item.jobId);
      jobs.push(normalizeAvatureItem(item, options.companyName, site.base));
      added += 1;
    }
    return added;
  };

  // Every request waits at least delayMs after the previous one.
  const request = async (url: string, accept: string): Promise<Response> => {
    if (requests > 0 && delayMs > 0) await sleep(delayMs);
    requests += 1;
    return fetchImpl(url, {
      headers: { "user-agent": USER_AGENT, accept },
    });
  };

  try {
    if (options.shouldCancel?.()) return { success: true, jobs };

    const feedUrlValue = feedUrl(site.base, pageSize);
    const feed = await request(
      feedUrlValue,
      "application/rss+xml, text/xml;q=0.9, */*;q=0.8",
    );
    const feedFailure = failureFor(feed, feedUrlValue);
    if (feedFailure) return { success: false, jobs, ...feedFailure };

    const feedBody = await feed.text();
    if (!isRssDocument(feedBody)) {
      return {
        success: false,
        jobs,
        error: looksLikeChallenge(feedBody)
          ? `Avature feed for ${options.careerUrl} returned a challenge page`
          : `Avature feed for ${options.careerUrl} did not return XML`,
        failure: looksLikeChallenge(feedBody) ? "blocked" : "error",
      };
    }
    add(parseRssItems(feedBody));

    for (let offset = 0; jobs.length < maxJobs; offset += pageSize) {
      if (options.shouldCancel?.()) break;

      const listUrl = searchListUrl(site.base, offset, pageSize);
      const response = await request(listUrl, "text/html");
      const listFailure = failureFor(response, listUrl);
      if (listFailure) return { success: false, jobs, ...listFailure };

      const html = await response.text();
      const page = parseSearchRows(html);
      if (page.rowCount === 0) {
        if (looksLikeChallenge(html)) {
          return {
            success: false,
            jobs,
            error: `Avature list for ${options.careerUrl} returned a challenge page`,
            failure: "blocked",
          };
        }
        break;
      }

      const added = add(page.items);
      if (added === 0) break;
      if (page.rowCount < pageSize) break;
    }

    return { success: true, jobs };
  } catch (error) {
    return {
      success: false,
      jobs,
      error: error instanceof Error ? error.message : "Unknown Avature error",
      failure: "error",
    };
  }
}

// Reads the company list the orchestrator passes in settings.
export function parseAvatureEntries(raw: string | undefined): AvatureEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (row): row is AvatureEntry =>
        !!row &&
        typeof row.companyName === "string" &&
        typeof row.careerUrl === "string",
    );
  } catch {
    return [];
  }
}
