import type {
  ExtractorManifest,
  ExtractorProgressEvent,
  TargetOutcome,
} from "@shared/types/extractors";
import { runWorkday, type WorkdayProgressEvent } from "./run";

const BETWEEN_COMPANIES_MS = 4_000;
const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function toProgress(event: WorkdayProgressEvent): ExtractorProgressEvent {
  if (event.type === "page_start") {
    return {
      phase: "list",
      listPagesProcessed: event.pageIndex - 1,
      jobPagesProcessed: event.totalCollected,
      currentUrl: event.careerUrl,
      detail: `Workday: fetching page ${event.pageIndex} (${event.totalCollected} collected)`,
    };
  }

  return {
    phase: "list",
    listPagesProcessed: event.pageIndex,
    jobPagesProcessed: event.totalCollected,
    currentUrl: event.careerUrl,
    detail: `Workday: page ${event.pageIndex} done, ${event.jobsOnPage} jobs (${event.totalCollected} total)`,
  };
}

export const manifest: ExtractorManifest = {
  id: "workday",
  displayName: "Workday",
  providesSources: ["workday"],
  async run(context) {
    if (context.shouldCancel?.()) {
      return { success: true, jobs: [] };
    }

    const watchlistJson = context.settings.workdayWatchlist;
    if (!watchlistJson) {
      return { success: true, jobs: [] };
    }

    let entries: Array<{ companyName: string; careerUrl: string }>;
    try {
      entries = JSON.parse(watchlistJson);
    } catch {
      return {
        success: false,
        jobs: [],
        error: "Invalid workdayWatchlist setting",
      };
    }

    if (!Array.isArray(entries) || entries.length === 0) {
      return { success: true, jobs: [] };
    }

    const allJobs: Awaited<ReturnType<typeof runWorkday>>["jobs"] = [];
    const targetOutcomes: TargetOutcome[] = [];

    for (const [index, entry] of entries.entries()) {
      if (context.shouldCancel?.()) break;
      // Space companies out; many tenants share Workday's rate limiter.
      if (index > 0) await sleep(BETWEEN_COMPANIES_MS);

      // One bad watchlist row must not stop the other companies.
      const company = entry?.companyName ?? "Unknown company";
      const careersUrl = entry?.careerUrl;
      try {
        const result = await runWorkday({
          careerUrl: entry.careerUrl,
          companyName: entry.companyName,
          searchTerms: context.searchTerms,
          shouldCancel: context.shouldCancel,
          onProgress: (event) => {
            if (context.shouldCancel?.()) return;
            context.onProgress?.(toProgress(event));
          },
        });

        // Keep jobs found before a mid-run failure; they are still valid.
        allJobs.push(...result.jobs);
        targetOutcomes.push({
          company,
          platform: "workday",
          status: result.success
            ? result.jobs.length > 0
              ? "ok"
              : "empty"
            : (result.failure ?? "error"),
          jobCount: result.jobs.length,
          error: result.success ? undefined : result.error,
          careersUrl,
        });
      } catch (error) {
        targetOutcomes.push({
          company,
          platform: "workday",
          status: "error",
          jobCount: 0,
          error: error instanceof Error ? error.message : String(error),
          careersUrl,
        });
      }
    }

    return { success: true, jobs: allJobs, targetOutcomes };
  },
};

export default manifest;
