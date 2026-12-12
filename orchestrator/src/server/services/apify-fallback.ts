// Apify fallback: sends targets the free extractors could not read to a hosted
// Apify actor. Two rules keep it honest:
//   - Blocked targets are never sent. A site that refused us is not routed
//     around through a third party.
//   - Each run has a dollar budget, enforced by Apify (maxTotalChargeUsd) and
//     by sizing each actor call so it cannot exceed the remaining budget.

import { logger } from "@infra/logger";
import type { CreateJobInput, TargetOutcome } from "@shared/types";

const APIFY_API = "https://api.apify.com/v2";
const MIN_CHARGE_USD = 0.01;
const MAX_ITEMS_PER_TARGET = 500;
const RUN_TIMEOUT_SECONDS = 240;
const DEFAULT_BUDGET_USD = 5;

export type FallbackPlatform = "workday" | "icims";

interface ActorSpec {
  actorId: string;
  // Listing price per job, used to size each call against the budget.
  // Estimates from the Apify store; the real charge is shown in Apify.
  pricePerJobUsd: number;
  sourceId: FallbackPlatform;
}

export const ACTORS: Record<FallbackPlatform, ActorSpec> = {
  workday: {
    actorId: "usefulapi~workday-jobs-scraper",
    pricePerJobUsd: 0.00019,
    sourceId: "workday",
  },
  icims: {
    actorId: "glitchbound~icims-jobs-scraper",
    pricePerJobUsd: 0.0015,
    sourceId: "icims",
  },
};

const WORKDAY_HOST = /^([^.]+)\.wd\d+\.myworkdayjobs\.com$/i;
const ICIMS_HOST = /\.icims\.com$/i;
const LOCALE_SEGMENT = /^[a-z]{2}-[A-Z]{2}$/;

export interface FallbackSite {
  platform: FallbackPlatform;
  // The address the actor needs: a Workday site URL, or an iCIMS portal host.
  actorInput: string;
}

export interface FallbackRequest extends FallbackSite {
  company: string;
  careersUrl: string;
}

// Works out which actor can read a careers URL, from its host. Homepages
// (for example https://www.interac.ca/en/about/careers/) return null, because
// the actor needs the job board's own address.
export function detectFallbackSite(careersUrl: string): FallbackSite | null {
  let url: URL;
  try {
    url = new URL(careersUrl);
  } catch {
    return null;
  }

  const workday = url.hostname.match(WORKDAY_HOST);
  if (workday) {
    const segments = url.pathname.split("/").filter(Boolean);
    const site = LOCALE_SEGMENT.test(segments[0] ?? "")
      ? segments[1]
      : segments[0];
    if (!site) return null;
    return {
      platform: "workday",
      actorInput: `${url.origin}/${site}`,
    };
  }

  if (ICIMS_HOST.test(url.hostname)) {
    return { platform: "icims", actorInput: url.hostname };
  }

  return null;
}

export function selectFallbackRequests(outcomes: readonly TargetOutcome[]): {
  requests: FallbackRequest[];
  skipped: Array<{ company: string; reason: string }>;
} {
  const requests: FallbackRequest[] = [];
  const skipped: Array<{ company: string; reason: string }> = [];
  const seen = new Set<string>();

  for (const outcome of outcomes) {
    if (outcome.status === "blocked") {
      skipped.push({
        company: outcome.company,
        reason: "blocked by the site; not routed through Apify",
      });
      continue;
    }
    if (outcome.status !== "not_covered" && outcome.status !== "error") {
      continue;
    }
    if (!outcome.careersUrl) {
      skipped.push({ company: outcome.company, reason: "no careers URL" });
      continue;
    }

    const site = detectFallbackSite(outcome.careersUrl);
    if (!site) {
      skipped.push({
        company: outcome.company,
        reason:
          "careers URL is not a Workday or iCIMS job board (no actor can read it)",
      });
      continue;
    }

    const key = `${site.platform}:${site.actorInput.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    requests.push({
      company: outcome.company,
      careersUrl: outcome.careersUrl,
      ...site,
    });
  }

  return { requests, skipped };
}

export function maxItemsForBudget(
  budgetUsd: number,
  pricePerJobUsd: number,
): number {
  if (budgetUsd <= 0 || pricePerJobUsd <= 0) return 0;
  return Math.min(MAX_ITEMS_PER_TARGET, Math.floor(budgetUsd / pricePerJobUsd));
}

export function buildActorInput(
  request: FallbackRequest,
  maxItems: number,
): Record<string, unknown> {
  // Proxies are switched off on purpose: we do not use proxy rotation to get
  // past a site's defences.
  if (request.platform === "workday") {
    return {
      sites: [request.actorInput],
      maxJobs: maxItems,
      includeDetails: false,
      proxyConfiguration: { useApifyProxy: false },
    };
  }
  return {
    boards: [request.actorInput],
    maxItems,
    includeDescription: false,
    proxyConfiguration: { useApifyProxy: false },
  };
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

// Maps one actor row to our job format. Field names come from each actor's
// documented output. Rows without a title or a job URL are dropped.
export function toCreateJobInput(
  item: Record<string, unknown>,
  request: FallbackRequest,
): CreateJobInput | null {
  const title = text(item.title);
  const jobUrl = text(item.url) ?? text(item.jobUrl);
  if (!title || !jobUrl) return null;

  const platform = request.platform;
  const applyUrl = text(item.applyUrl) ?? jobUrl;
  const location =
    text(item.location) ??
    [item.city, item.region, item.country].map(text).filter(Boolean).join(", ");
  // datePosted is Workday's field; postedAt is iCIMS's.
  const postedAt =
    text(item.datePosted) ?? text(item.postedAt) ?? text(item.postedDate);
  const description = text(item.descriptionText) ?? text(item.description);

  return {
    source: ACTORS[platform].sourceId,
    sourceJobId: text(item.jobId) ?? text(item.requisitionId),
    title,
    employer: text(item.company) ?? request.company,
    jobUrl,
    applicationLink: applyUrl,
    location: location || undefined,
    datePosted: postedAt ? postedAt.slice(0, 10) : undefined,
    jobDescription: description,
  };
}

interface RunActorArgs {
  fetchImpl: typeof fetch;
  token: string;
  actorId: string;
  input: Record<string, unknown>;
  budgetUsd: number;
}

async function runActor(args: RunActorArgs): Promise<unknown[]> {
  // The token goes in the Authorization header, never in the URL, so it does
  // not end up in logs.
  const charge = Math.max(args.budgetUsd, MIN_CHARGE_USD).toFixed(2);
  const url =
    `${APIFY_API}/acts/${args.actorId}/run-sync-get-dataset-items` +
    `?maxTotalChargeUsd=${charge}&timeout=${RUN_TIMEOUT_SECONDS}`;

  const response = await args.fetchImpl(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${args.token}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify(args.input),
    signal: AbortSignal.timeout((RUN_TIMEOUT_SECONDS + 30) * 1000),
  });

  if (response.status === 401 || response.status === 403) {
    throw new Error(`Apify rejected the token (HTTP ${response.status})`);
  }
  if (!response.ok) {
    throw new Error(`Apify returned HTTP ${response.status}`);
  }

  const body: unknown = await response.json();
  if (!Array.isArray(body)) {
    throw new Error("Apify returned an unexpected response");
  }
  return body;
}

export interface ApifyEnv {
  enabled: boolean;
  token: string | undefined;
  budgetUsd: number;
}

export function readApifyEnv(env: NodeJS.ProcessEnv = process.env): ApifyEnv {
  const budget = Number(env.APIFY_BUDGET_USD ?? DEFAULT_BUDGET_USD);
  return {
    enabled: env.APIFY_FALLBACK_ENABLED === "true",
    token: env.APIFY_TOKEN?.trim() || undefined,
    budgetUsd:
      Number.isFinite(budget) && budget > 0 ? budget : DEFAULT_BUDGET_USD,
  };
}

export interface ApifyFallbackResult {
  jobs: CreateJobInput[];
  outcomes: TargetOutcome[];
  errors: string[];
}

export async function runApifyFallback(args: {
  outcomes: readonly TargetOutcome[];
  env: ApifyEnv;
  fetchImpl?: typeof fetch;
  shouldCancel?: () => boolean;
}): Promise<ApifyFallbackResult> {
  const result: ApifyFallbackResult = { jobs: [], outcomes: [], errors: [] };
  if (!args.env.enabled) return result;

  const { requests, skipped } = selectFallbackRequests(args.outcomes);
  logger.info("Apify fallback selection", {
    requested: requests.length,
    skipped: skipped.length,
  });
  if (requests.length === 0) return result;

  if (!args.env.token) {
    result.errors.push(
      `Apify fallback is enabled but APIFY_TOKEN is not set; ${requests.length} target(s) not attempted`,
    );
    return result;
  }

  const fetchImpl = args.fetchImpl ?? fetch;
  let spentUsd = 0;

  for (const request of requests) {
    if (args.shouldCancel?.()) break;

    const actor = ACTORS[request.platform];
    const remainingUsd = args.env.budgetUsd - spentUsd;
    const outcomePlatform = `apify/${request.platform}`;
    const maxItems = maxItemsForBudget(remainingUsd, actor.pricePerJobUsd);

    if (maxItems < 1) {
      result.outcomes.push({
        company: request.company,
        platform: outcomePlatform,
        status: "error",
        jobCount: 0,
        error: "Apify budget reached for this run",
        careersUrl: request.careersUrl,
      });
      continue;
    }

    try {
      const items = await runActor({
        fetchImpl,
        token: args.env.token,
        actorId: actor.actorId,
        input: buildActorInput(request, maxItems),
        budgetUsd: remainingUsd,
      });
      const jobs = items.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const job = toCreateJobInput(item as Record<string, unknown>, request);
        return job ? [job] : [];
      });

      // Estimate from the listing price. The Apify console has the real charge.
      spentUsd += items.length * actor.pricePerJobUsd;
      result.jobs.push(...jobs);
      result.outcomes.push({
        company: request.company,
        platform: outcomePlatform,
        status: jobs.length > 0 ? "ok" : "empty",
        jobCount: jobs.length,
        careersUrl: request.careersUrl,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result.outcomes.push({
        company: request.company,
        platform: outcomePlatform,
        status: "error",
        jobCount: 0,
        error: message,
        careersUrl: request.careersUrl,
      });
    }
  }

  logger.info("Apify fallback finished", {
    jobs: result.jobs.length,
    estimatedSpendUsd: Number(spentUsd.toFixed(4)),
    budgetUsd: args.env.budgetUsd,
  });

  return result;
}
