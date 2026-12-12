import { createHash } from "node:crypto";
import type { CreateJobInput } from "@shared/types/jobs";
import type { RunBudget } from "./budget";
import {
  type ExtractedJob,
  extractJobs,
  parseExtraction,
  parseHttpUrl,
  scrapeMarkdown,
} from "./client";
import { JSON_EXTRACT_CREDITS, MARKDOWN_SCRAPE_CREDITS } from "./costs";

export interface CareersReaderInput {
  careerUrl: string;
  companyName: string;
  // Hash of the markdown the last successful run read. Null when never read.
  previousHash: string | null;
  budget: RunBudget;
  // Read from process.env.Firecrawl_API by the caller. Never logged.
  apiKey: string | undefined;
  fetchImpl?: typeof fetch;
}

export interface CareersReaderResult {
  success: boolean;
  jobs: CreateJobInput[];
  // Set only when the page was read and any extraction succeeded. Store it so
  // the next run can compare. Left unset on failure, so the next run retries.
  contentHash?: string;
  // True when the JSON extraction step ran in this run.
  extracted: boolean;
  error?: string;
}

export function hashMarkdown(markdown: string): string {
  return createHash("sha256").update(markdown, "utf8").digest("hex");
}

function fail(error: string): CareersReaderResult {
  return { success: false, jobs: [], extracted: false, error };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown Firecrawl error";
}

function toCreateJobInput(
  job: ExtractedJob,
  companyName: string,
): CreateJobInput {
  return {
    source: "firecrawl",
    title: job.title,
    employer: companyName,
    jobUrl: job.url,
    applicationLink: job.url,
    location: job.location,
    datePosted: job.postedDate,
  };
}

// Reads one careers page. The markdown is scraped and hashed first. The JSON
// extraction runs only when the hash differs from the stored one, so an
// unchanged page costs one credit.
export async function runFirecrawlCareers(
  input: CareersReaderInput,
): Promise<CareersReaderResult> {
  const url = parseHttpUrl(input.careerUrl);
  if (!url) return fail("Careers URL is not a valid http(s) URL");

  const { apiKey, budget } = input;
  if (!apiKey) return fail("Firecrawl is not configured (Firecrawl_API unset)");

  const fetchImpl = input.fetchImpl ?? fetch;
  const pageUrl = url.toString();

  if (!budget.canAfford(MARKDOWN_SCRAPE_CREDITS)) {
    return fail("Firecrawl budget reached for this run");
  }
  // Spend is recorded before the call. A failed call may still be billed.
  budget.spend(MARKDOWN_SCRAPE_CREDITS);
  let markdown: string;
  try {
    markdown = await scrapeMarkdown({ apiKey, url: pageUrl, fetchImpl });
  } catch (error) {
    return fail(errorMessage(error));
  }

  const contentHash = hashMarkdown(markdown);
  if (contentHash === input.previousHash) {
    return { success: true, jobs: [], contentHash, extracted: false };
  }

  if (!budget.canAfford(JSON_EXTRACT_CREDITS)) {
    return fail("Firecrawl budget reached for this run; extraction deferred");
  }
  budget.spend(JSON_EXTRACT_CREDITS);
  let json: unknown;
  try {
    json = await extractJobs({ apiKey, url: pageUrl, fetchImpl });
  } catch (error) {
    return fail(errorMessage(error));
  }

  const parsed = parseExtraction(json, pageUrl);
  if (!parsed) {
    return fail("Firecrawl extraction returned an unexpected shape");
  }

  return {
    success: true,
    jobs: parsed.jobs.map((job) => toCreateJobInput(job, input.companyName)),
    contentHash,
    extracted: true,
  };
}
