import type { CreateJobInput } from "./jobs";

export interface ExtractorProgressEvent {
  phase?: "list" | "job";
  currentUrl?: string;
  termsProcessed?: number;
  termsTotal?: number;
  listPagesProcessed?: number;
  listPagesTotal?: number;
  jobCardsFound?: number;
  jobPagesEnqueued?: number;
  jobPagesSkipped?: number;
  jobPagesProcessed?: number;
  detail?: string;
}

export interface ExtractorRuntimeContext {
  source: string;
  selectedSources: string[];
  settings: Record<string, string | undefined>;
  searchTerms: string[];
  selectedCountry: string;
  getExistingJobUrls?: () => Promise<string[]>;
  shouldCancel?: () => boolean;
  onProgress?: (event: ExtractorProgressEvent) => void;
}

// Per-target result of one run. "not_covered" means the target's platform has
// no extractor yet, so it was not attempted.
export type TargetStatus = "ok" | "empty" | "blocked" | "error" | "not_covered";

export interface TargetOutcome {
  company: string;
  platform: string;
  status: TargetStatus;
  jobCount: number;
  error?: string;
  careersUrl?: string;
}

export interface ExtractorRunResult {
  success: boolean;
  jobs: CreateJobInput[];
  error?: string;
  targetOutcomes?: TargetOutcome[];
}

export interface ExtractorManifest {
  id: string;
  displayName: string;
  providesSources: readonly string[];
  requiredEnvVars?: readonly string[];
  run: (context: ExtractorRuntimeContext) => Promise<ExtractorRunResult>;
}
