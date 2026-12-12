import type {
  ExtractorManifest,
  ExtractorProgressEvent,
} from "@shared/types/extractors";
import { parseTargets } from "./src/boards";
import { runAtsBoards } from "./src/run";

export const manifest: ExtractorManifest = {
  id: "ats-boards",
  displayName: "Company job boards (Greenhouse, Lever, Ashby)",
  providesSources: ["greenhouse", "lever", "ashby"],
  async run(context) {
    if (context.shouldCancel?.()) {
      return { success: true, jobs: [] };
    }

    const result = await runAtsBoards({
      targets: parseTargets(context.settings.atsTargets),
      searchTerms: context.searchTerms,
      shouldCancel: context.shouldCancel,
      onProgress: (event) => {
        if (context.shouldCancel?.()) return;
        const progress: ExtractorProgressEvent = {
          phase: "list",
          termsProcessed: event.boardIndex,
          termsTotal: event.boardTotal,
          currentUrl: event.company,
          jobPagesEnqueued: event.jobsFound,
          detail: `Company boards: ${event.boardIndex}/${event.boardTotal} (${event.company}, ${event.jobsFound} Canadian matches)`,
        };
        context.onProgress?.(progress);
      },
    });

    return result;
  },
};

export default manifest;
