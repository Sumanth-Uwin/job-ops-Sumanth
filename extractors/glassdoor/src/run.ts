import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { CreateJobInput } from "@shared/types/jobs";

const srcDir = dirname(fileURLToPath(import.meta.url));
const EXTRACTOR_DIR = join(srcDir, "..");
const DATASET_PATH = join(EXTRACTOR_DIR, "storage/datasets/default/jobs.json");
const STORAGE_DATASET_DIR = join(EXTRACTOR_DIR, "storage/datasets/default");
const JOBOPS_PROGRESS_PREFIX = "JOBOPS_PROGRESS ";
const require = createRequire(import.meta.url);
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const TSX_CLI_PATH = resolveTsxCliPath();

export type GlassdoorProgressEvent =
  | {
      type: "term_start";
      termIndex: number;
      termTotal: number;
      searchTerm: string;
    }
  | {
      type: "page_fetched";
      termIndex: number;
      termTotal: number;
      searchTerm: string;
      pageNo: number;
      totalCollected: number;
    }
  | {
      type: "term_complete";
      termIndex: number;
      termTotal: number;
      searchTerm: string;
      jobsFoundTerm: number;
    };

export interface RunGlassdoorOptions {
  searchTerms?: string[];
  country?: string;
  locations?: string[];
  workplaceTypes?: Array<"remote" | "hybrid" | "onsite">;
  maxJobsPerTerm?: number;
  onProgress?: (event: GlassdoorProgressEvent) => void;
  shouldCancel?: () => boolean;
}

export interface GlassdoorResult {
  success: boolean;
  jobs: CreateJobInput[];
  error?: string;
}

function resolveTsxCliPath(): string | null {
  const candidates = [
    "tsx/dist/cli.mjs",
    resolve(EXTRACTOR_DIR, "../../node_modules/tsx/dist/cli.mjs"),
    resolve(EXTRACTOR_DIR, "node_modules/tsx/dist/cli.mjs"),
  ];

  for (const candidate of candidates) {
    try {
      return candidate.endsWith(".mjs") && candidate.includes("\\")
        ? candidate
        : require.resolve(candidate);
    } catch {
      // continue
    }
  }

  return null;
}

function canRunNpmCommand(): boolean {
  const result = spawnSync(npmCommand, ["--version"], { stdio: "ignore" });
  return !result.error && result.status === 0;
}

function parseProgressLine(line: string): GlassdoorProgressEvent | null {
  if (!line.startsWith(JOBOPS_PROGRESS_PREFIX)) return null;
  const raw = line.slice(JOBOPS_PROGRESS_PREFIX.length).trim();

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }

  const event = typeof parsed.event === "string" ? parsed.event : null;
  const termIndex =
    typeof parsed.termIndex === "number" ? parsed.termIndex : null;
  const termTotal =
    typeof parsed.termTotal === "number" ? parsed.termTotal : null;
  const searchTerm =
    typeof parsed.searchTerm === "string" ? parsed.searchTerm : "";
  if (!event || termIndex === null || termTotal === null) return null;

  if (event === "term_start") {
    return { type: "term_start", termIndex, termTotal, searchTerm };
  }

  if (event === "page_fetched") {
    const pageNo = typeof parsed.pageNo === "number" ? parsed.pageNo : null;
    if (pageNo === null) return null;
    return {
      type: "page_fetched",
      termIndex,
      termTotal,
      searchTerm,
      pageNo,
      totalCollected:
        typeof parsed.totalCollected === "number" ? parsed.totalCollected : 0,
    };
  }

  if (event === "term_complete") {
    return {
      type: "term_complete",
      termIndex,
      termTotal,
      searchTerm,
      jobsFoundTerm:
        typeof parsed.jobsFoundTerm === "number" ? parsed.jobsFoundTerm : 0,
    };
  }

  return null;
}

async function clearStorageDataset(): Promise<void> {
  await rm(STORAGE_DATASET_DIR, { recursive: true, force: true });
  await mkdir(STORAGE_DATASET_DIR, { recursive: true });
}

async function readDataset(): Promise<CreateJobInput[]> {
  const content = await readFile(DATASET_PATH, "utf-8");
  const parsed = JSON.parse(content) as unknown;
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (value): value is CreateJobInput =>
      Boolean(value) &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      "jobUrl" in value &&
      "title" in value &&
      "employer" in value,
  );
}

export async function runGlassdoor(
  options: RunGlassdoorOptions = {},
): Promise<GlassdoorResult> {
  const searchTerms =
    options.searchTerms && options.searchTerms.length > 0
      ? options.searchTerms
      : ["software engineer"];
  const useNpmCommand = canRunNpmCommand();

  if (!useNpmCommand && !TSX_CLI_PATH) {
    return {
      success: false,
      jobs: [],
      error: "Unable to execute Glassdoor extractor (npm/tsx unavailable)",
    };
  }

  try {
    await clearStorageDataset();
    let stderrBuffer = "";

    await new Promise<void>((resolve, reject) => {
      const extractorEnv = {
        ...process.env,
        JOBOPS_EMIT_PROGRESS: "1",
        GLASSDOOR_SEARCH_TERMS: JSON.stringify(searchTerms),
        GLASSDOOR_COUNTRY: options.country ?? "canada",
        GLASSDOOR_LOCATIONS: JSON.stringify(options.locations ?? []),
        GLASSDOOR_WORKPLACE_TYPES: JSON.stringify(
          options.workplaceTypes ?? ["remote", "hybrid", "onsite"],
        ),
        GLASSDOOR_MAX_JOBS_PER_TERM: String(options.maxJobsPerTerm ?? 50),
        GLASSDOOR_OUTPUT_JSON: DATASET_PATH,
      };

      const child = useNpmCommand
        ? spawn(npmCommand, ["run", "start"], {
            cwd: EXTRACTOR_DIR,
            stdio: ["ignore", "pipe", "pipe"],
            env: extractorEnv,
          })
        : (() => {
            const tsxCliPath = TSX_CLI_PATH;
            if (!tsxCliPath) {
              throw new Error(
                "Unable to execute Glassdoor extractor (npm/tsx unavailable)",
              );
            }

            return spawn(process.execPath, [tsxCliPath, "src/main.ts"], {
              cwd: EXTRACTOR_DIR,
              stdio: ["ignore", "pipe", "pipe"],
              env: extractorEnv,
            });
          })();

      const handleLine = (line: string, stream: NodeJS.WriteStream) => {
        const progressEvent = parseProgressLine(line);
        if (progressEvent) {
          options.onProgress?.(progressEvent);
          return;
        }
        if (stream === process.stderr) {
          stderrBuffer = `${stderrBuffer}\n${line}`.slice(-4000);
        }
        stream.write(`${line}\n`);
      };

      const stdoutRl = child.stdout
        ? createInterface({ input: child.stdout })
        : null;
      const stderrRl = child.stderr
        ? createInterface({ input: child.stderr })
        : null;

      stdoutRl?.on("line", (line) => handleLine(line, process.stdout));
      stderrRl?.on("line", (line) => handleLine(line, process.stderr));

      child.on("close", (code) => {
        stdoutRl?.close();
        stderrRl?.close();
        if (code === 0) resolve();
        else {
          const detail = stderrBuffer.trim();
          reject(
            new Error(
              detail
                ? `Glassdoor extractor exited with code ${code}: ${detail}`
                : `Glassdoor extractor exited with code ${code}`,
            ),
          );
        }
      });
      child.on("error", reject);
    });

    const runJobs = await readDataset();
    const jobs: CreateJobInput[] = [];
    const seen = new Set<string>();

    for (const job of runJobs) {
      if (options.shouldCancel?.()) {
        return { success: true, jobs };
      }
      const key = job.sourceJobId || job.jobUrl;
      if (seen.has(key)) continue;
      seen.add(key);
      jobs.push(job);
    }

    return { success: true, jobs };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, jobs: [], error: message };
  }
}
