import type { TargetOutcome } from "@shared/types/extractors";
import type { CreateJobInput } from "@shared/types/jobs";
import {
  type BoardRef,
  boardsFromTargets,
  isBoardProvider,
  TARGETS,
  type TargetRef,
} from "./boards";
import { isCanadianLocation } from "./canada";
import {
  createPacedJsonFetcher,
  HttpError,
  type PacedFetchOptions,
} from "./http";
import { boardUrl, parseBoard, toCreateJobInput } from "./providers";

export interface AtsBoardsProgressEvent {
  boardIndex: number;
  boardTotal: number;
  company: string;
  jobsFound: number;
}

export interface RunAtsBoardsOptions {
  boards?: readonly BoardRef[];
  targets?: readonly TargetRef[];
  searchTerms?: string[];
  fetchOptions?: PacedFetchOptions;
  fetchJson?: (url: string) => Promise<unknown>;
  shouldCancel?: () => boolean;
  onProgress?: (event: AtsBoardsProgressEvent) => void;
}

export interface AtsBoardsResult {
  success: boolean;
  jobs: CreateJobInput[];
  error?: string;
  targetOutcomes: TargetOutcome[];
}

// Keeps a posting when its title shares a word (3+ letters) with a search
// term. With no search terms, every title is kept.
export function titleMatches(title: string, searchTerms: string[]): boolean {
  const words = searchTerms
    .flatMap((term) => term.toLowerCase().split(/[^a-z0-9+#.]+/))
    .filter((word) => word.length >= 3);
  if (words.length === 0) return true;
  const lowered = title.toLowerCase();
  return words.some((word) => lowered.includes(word));
}

// Rate limiting (429) and Cloudflare-style refusals (403) mean the site is
// blocking us. We report that and do not try to work around it.
function failureStatus(error: unknown): "blocked" | "error" {
  if (
    error instanceof HttpError &&
    (error.status === 429 || error.status === 403)
  ) {
    return "blocked";
  }
  return "error";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function runAtsBoards(
  options: RunAtsBoardsOptions = {},
): Promise<AtsBoardsResult> {
  const targets = options.targets ?? TARGETS;
  const boards = options.boards ?? boardsFromTargets(targets);
  const fetchJson =
    options.fetchJson ?? createPacedJsonFetcher(options.fetchOptions);
  const searchTerms = options.searchTerms ?? [];
  const seenUrls = new Set<string>();
  const jobs: CreateJobInput[] = [];
  const failures: string[] = [];
  const targetOutcomes: TargetOutcome[] = [];
  let succeeded = 0;

  for (const [index, board] of boards.entries()) {
    if (options.shouldCancel?.()) break;

    try {
      const body = await fetchJson(boardUrl(board));
      const postings = parseBoard(board.provider, body);
      let kept = 0;

      for (const posting of postings) {
        if (!posting.jobUrl || seenUrls.has(posting.jobUrl)) continue;
        if (!isCanadianLocation(posting.location)) continue;
        if (!titleMatches(posting.title, searchTerms)) continue;
        seenUrls.add(posting.jobUrl);
        jobs.push(toCreateJobInput(board, posting));
        kept += 1;
      }

      succeeded += 1;
      targetOutcomes.push({
        company: board.company,
        platform: board.provider,
        status: kept === 0 ? "empty" : "ok",
        jobCount: kept,
      });
      options.onProgress?.({
        boardIndex: index + 1,
        boardTotal: boards.length,
        company: board.company,
        jobsFound: kept,
      });
    } catch (error) {
      const message = errorMessage(error);
      failures.push(`${board.company} (${board.provider}): ${message}`);
      targetOutcomes.push({
        company: board.company,
        platform: board.provider,
        status: failureStatus(error),
        jobCount: 0,
        error: message,
      });
    }
  }

  // Targets on platforms with no extractor yet, or with no board token, are
  // reported as not covered so the coverage report can list them.
  for (const target of targets) {
    if (isBoardProvider(target.platform) && target.token) continue;
    targetOutcomes.push({
      company: target.company,
      platform: target.platform,
      status: "not_covered",
      jobCount: 0,
      error:
        isBoardProvider(target.platform) && !target.token
          ? "missing board token"
          : undefined,
      careersUrl: target.careersUrl ?? undefined,
    });
  }

  if (succeeded === 0 && failures.length > 0) {
    return {
      success: false,
      jobs: [],
      error: `All ${failures.length} board requests failed: ${failures.join("; ")}`,
      targetOutcomes,
    };
  }

  return { success: true, jobs, targetOutcomes };
}
