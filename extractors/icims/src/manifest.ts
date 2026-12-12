import type {
  ExtractorManifest,
  ExtractorProgressEvent,
} from "@shared/types/extractors";
import { type IcimsProgressEvent, runIcims } from "./run";

function toProgress(event: IcimsProgressEvent): ExtractorProgressEvent {
  if (event.type === "page_start") {
    return {
      phase: "list",
      listPagesProcessed: event.pageIndex - 1,
      jobPagesProcessed: event.totalCollected,
      currentUrl: event.careerUrl,
      detail: `iCIMS: fetching page ${event.pageIndex} (${event.totalCollected} collected)`,
    };
  }

  return {
    phase: "list",
    listPagesProcessed: event.pageIndex,
    jobPagesProcessed: event.totalCollected,
    currentUrl: event.careerUrl,
    detail: `iCIMS: page ${event.pageIndex} done, ${event.jobsOnPage} jobs (${event.totalCollected} total)`,
  };
}

export const manifest: ExtractorManifest = {
  id: "icims",
  displayName: "iCIMS",
  providesSources: ["icims"],
  async run(context) {
    if (context.shouldCancel?.()) {
      return { success: true, jobs: [] };
    }

    const watchlistJson = context.settings.icimsWatchlist;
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
        error: "Invalid icimsWatchlist setting",
      };
    }

    if (!Array.isArray(entries) || entries.length === 0) {
      return { success: true, jobs: [] };
    }

    const allJobs: Awaited<ReturnType<typeof runIcims>>["jobs"] = [];

    for (const entry of entries) {
      if (context.shouldCancel?.()) break;

      const result = await runIcims({
        careerUrl: entry.careerUrl,
        companyName: entry.companyName,
        searchTerms: context.searchTerms,
        shouldCancel: context.shouldCancel,
        onProgress: (event) => {
          if (context.shouldCancel?.()) return;
          context.onProgress?.(toProgress(event));
        },
      });

      if (result.success) {
        allJobs.push(...result.jobs);
      }
    }

    return { success: true, jobs: allJobs };
  },
};

export default manifest;
