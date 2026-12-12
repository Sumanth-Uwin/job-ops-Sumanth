// Turns the public JSON of Greenhouse, Lever, and Ashby job boards into
// normalised postings. Parsing is pure so it can be tested with fixtures.

import type { CreateJobInput } from "@shared/types/jobs";
import type { BoardProvider, BoardRef } from "./boards";

export interface NormalizedPosting {
  id: string;
  title: string;
  location: string;
  jobUrl: string;
  applyUrl?: string;
  datePosted?: string;
  description?: string;
  isRemote?: boolean;
}

export function boardUrl(board: BoardRef): string {
  const token = encodeURIComponent(board.token);
  switch (board.provider) {
    case "greenhouse":
      return `https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`;
    case "lever":
      return `https://api.lever.co/v0/postings/${token}?mode=json`;
    case "ashby":
      return `https://api.ashbyhq.com/posting-api/job-board/${token}`;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

// Greenhouse returns entity-escaped HTML: decode to markup, strip the tags,
// then decode the text itself.
export function stripHtml(value: string): string {
  return decodeEntities(decodeEntities(value).replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function parseGreenhouse(body: unknown): NormalizedPosting[] {
  const jobs = Array.isArray(asRecord(body).jobs)
    ? (asRecord(body).jobs as unknown[])
    : [];
  return jobs.map((raw) => {
    const job = asRecord(raw);
    return {
      id: String(job.id ?? ""),
      title: asString(job.title),
      location: asString(asRecord(job.location).name),
      jobUrl: asString(job.absolute_url),
      datePosted: asString(job.first_published) || asString(job.updated_at),
      description: stripHtml(asString(job.content)),
    };
  });
}

export function parseLever(body: unknown): NormalizedPosting[] {
  const postings = Array.isArray(body) ? body : [];
  return postings.map((raw) => {
    const job = asRecord(raw);
    const categories = asRecord(job.categories);
    const allLocations = Array.isArray(categories.allLocations)
      ? (categories.allLocations as unknown[]).map(asString)
      : [];
    const createdAt =
      typeof job.createdAt === "number"
        ? new Date(job.createdAt).toISOString()
        : undefined;
    return {
      id: String(job.id ?? ""),
      title: asString(job.text),
      location: [asString(categories.location), ...allLocations]
        .filter(Boolean)
        .join("; "),
      jobUrl: asString(job.hostedUrl),
      applyUrl: asString(job.applyUrl) || undefined,
      datePosted: createdAt,
      description: asString(job.descriptionPlain),
      isRemote: asString(job.workplaceType) === "remote" || undefined,
    };
  });
}

export function parseAshby(body: unknown): NormalizedPosting[] {
  const jobs = Array.isArray(asRecord(body).jobs)
    ? (asRecord(body).jobs as unknown[])
    : [];
  return jobs.map((raw) => {
    const job = asRecord(raw);
    const postal = asRecord(asRecord(job.address).postalAddress);
    const secondary = Array.isArray(job.secondaryLocations)
      ? (job.secondaryLocations as unknown[]).map((loc) =>
          asString(asRecord(loc).location),
        )
      : [];
    const location = [
      asString(job.location),
      ...secondary,
      asString(postal.addressLocality),
      asString(postal.addressRegion),
      asString(postal.addressCountry),
    ]
      .filter(Boolean)
      .join("; ");
    return {
      id: String(job.id ?? ""),
      title: asString(job.title),
      location,
      jobUrl: asString(job.jobUrl),
      applyUrl: asString(job.applyUrl) || undefined,
      datePosted: asString(job.publishedAt) || undefined,
      description: asString(job.descriptionPlain),
      isRemote: job.isRemote === true ? true : undefined,
    };
  });
}

export function parseBoard(
  provider: BoardProvider,
  body: unknown,
): NormalizedPosting[] {
  switch (provider) {
    case "greenhouse":
      return parseGreenhouse(body);
    case "lever":
      return parseLever(body);
    case "ashby":
      return parseAshby(body);
  }
}

export function toCreateJobInput(
  board: BoardRef,
  posting: NormalizedPosting,
): CreateJobInput {
  return {
    source: board.provider,
    title: posting.title,
    employer: board.company,
    jobUrl: posting.jobUrl,
    applicationLink: posting.applyUrl ?? posting.jobUrl,
    location: posting.location || undefined,
    datePosted: posting.datePosted,
    jobDescription: posting.description || undefined,
    sourceJobId: posting.id || undefined,
    isRemote: posting.isRemote,
  };
}
