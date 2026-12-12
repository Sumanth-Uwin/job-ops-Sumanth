import type {
  ExtractorManifest,
  TargetOutcome,
} from "@shared/types/extractors";
import { BOFA_CAREERS_URL, runBofa } from "./src/run";

const COMPANY_NAME = "Bank of America";

export const manifest: ExtractorManifest = {
  id: "bofa",
  displayName: "Bank of America careers",
  providesSources: ["bofa"],
  async run(context) {
    // One fixed site with no per-company list, so the settings are not read.
    const result = await runBofa({
      shouldCancel: context.shouldCancel,
    });

    const targetOutcomes: TargetOutcome[] = [
      {
        company: COMPANY_NAME,
        platform: "bofa",
        status: result.success
          ? result.jobs.length > 0
            ? "ok"
            : "empty"
          : (result.failure ?? "error"),
        jobCount: result.jobs.length,
        error: result.success ? undefined : result.error,
        careersUrl: BOFA_CAREERS_URL,
      },
    ];

    return { success: true, jobs: result.jobs, targetOutcomes };
  },
};

export default manifest;
