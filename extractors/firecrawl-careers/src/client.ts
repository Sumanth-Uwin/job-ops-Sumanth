import { z } from "zod";

const FIRECRAWL_API = "https://api.firecrawl.dev/v2";
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_URL_LENGTH = 2048;
const MAX_JOBS_PER_PAGE = 200;

export class FirecrawlError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "FirecrawlError";
    this.status = status;
  }
}

// Accepts only absolute http(s) URLs without embedded credentials. A relative
// URL is resolved against base when one is given.
export function parseHttpUrl(raw: string, base?: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = base ? new URL(trimmed, base) : new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (!url.hostname) return null;
  return url;
}

// The JSON the extraction step must return. Firecrawl enforces it as a schema,
// and parseExtraction checks it again on the way back in.
export const EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    jobs: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          location: { type: "string" },
          url: { type: "string" },
          postedDate: { type: "string" },
        },
        required: ["title", "url"],
      },
    },
  },
  required: ["jobs"],
} as const;

const EXTRACTION_PROMPT =
  "List every open job posting on this careers page. For each one give the job title, " +
  "the location, the absolute URL of the posting, and the posting date as YYYY-MM-DD if " +
  "the page shows it. Return an empty list if there are no postings.";

const envelopeSchema = z.object({
  success: z.boolean(),
  error: z.string().optional(),
  data: z
    .object({
      markdown: z.string().optional(),
      json: z.unknown().optional(),
    })
    .optional(),
});

const extractedRowSchema = z.object({
  title: z.string().trim().min(1).max(300),
  location: z.string().trim().max(300).nullish(),
  url: z.string().trim().min(1).max(MAX_URL_LENGTH),
  postedDate: z.string().trim().max(64).nullish(),
});

export interface ExtractedJob {
  title: string;
  location?: string;
  // Absolute http(s) URL of the posting.
  url: string;
  // YYYY-MM-DD, when the page gave a parseable date.
  postedDate?: string;
}

export interface ParsedExtraction {
  jobs: ExtractedJob[];
  dropped: number;
}

interface FirecrawlCallArgs {
  apiKey: string;
  url: string;
  body: Record<string, unknown>;
  fetchImpl: typeof fetch;
}

// The key travels in the Authorization header only. Error messages carry the
// HTTP status and nothing from the response body, so the key never shows up.
async function postScrape(args: FirecrawlCallArgs): Promise<unknown> {
  let response: Response;
  try {
    response = await args.fetchImpl(`${FIRECRAWL_API}/scrape`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${args.apiKey}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ url: args.url, ...args.body }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "network error";
    throw new FirecrawlError(`Firecrawl request failed: ${reason}`);
  }

  if (!response.ok) {
    throw new FirecrawlError(
      `Firecrawl returned HTTP ${response.status}`,
      response.status,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new FirecrawlError("Firecrawl returned a non-JSON response");
  }

  const parsed = envelopeSchema.safeParse(payload);
  if (!parsed.success) {
    throw new FirecrawlError("Firecrawl returned an unexpected response shape");
  }
  if (!parsed.data.success) {
    throw new FirecrawlError(
      `Firecrawl could not scrape the page${parsed.data.error ? `: ${parsed.data.error.slice(0, 200)}` : ""}`,
    );
  }
  return parsed.data.data ?? {};
}

// One markdown scrape. Cache is bypassed (maxAge 0) so a change on the page
// is seen on the next run, not up to two days later.
export async function scrapeMarkdown(args: {
  apiKey: string;
  url: string;
  fetchImpl: typeof fetch;
}): Promise<string> {
  const data = (await postScrape({
    ...args,
    body: { formats: ["markdown"], onlyMainContent: true, maxAge: 0 },
  })) as { markdown?: unknown };
  if (typeof data.markdown !== "string" || data.markdown.trim() === "") {
    throw new FirecrawlError("Firecrawl returned no markdown for the page");
  }
  return data.markdown;
}

// One scrape with a JSON format. Only called when the markdown hash changed.
export async function extractJobs(args: {
  apiKey: string;
  url: string;
  fetchImpl: typeof fetch;
}): Promise<unknown> {
  const data = (await postScrape({
    ...args,
    body: {
      formats: [
        { type: "json", prompt: EXTRACTION_PROMPT, schema: EXTRACTION_SCHEMA },
      ],
      onlyMainContent: true,
      maxAge: 0,
    },
  })) as { json?: unknown };
  return data.json;
}

function toIsoDate(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const direct = raw.match(/^\d{4}-\d{2}-\d{2}/);
  if (direct) return direct[0];
  const time = Date.parse(raw);
  return Number.isNaN(time)
    ? undefined
    : new Date(time).toISOString().slice(0, 10);
}

// Checks the extraction output. Returns null when the top-level shape is wrong.
// Rows that fail their own check are dropped and counted, not fatal.
export function parseExtraction(
  json: unknown,
  careerUrl: string,
): ParsedExtraction | null {
  if (!json || typeof json !== "object") return null;
  const rows = (json as { jobs?: unknown }).jobs;
  if (!Array.isArray(rows)) return null;

  const jobs: ExtractedJob[] = [];
  let dropped = 0;
  for (const raw of rows.slice(0, MAX_JOBS_PER_PAGE)) {
    const row = extractedRowSchema.safeParse(raw);
    const url = row.success ? parseHttpUrl(row.data.url, careerUrl) : null;
    if (!row.success || !url) {
      dropped += 1;
      continue;
    }
    jobs.push({
      title: row.data.title,
      location: row.data.location?.trim() || undefined,
      url: url.toString(),
      postedDate: toIsoDate(row.data.postedDate),
    });
  }
  dropped += Math.max(0, rows.length - MAX_JOBS_PER_PAGE);
  return { jobs, dropped };
}
