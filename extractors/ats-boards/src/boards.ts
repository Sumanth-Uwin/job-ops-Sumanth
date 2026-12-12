// The unified company list lives in data/targets.json. Each row is one company
// with its platform and, for Greenhouse, Lever or Ashby, its public board
// token (the segment in boards.greenhouse.io/<token>, jobs.lever.co/<token>,
// jobs.ashbyhq.com/<token>). Tokens are public identifiers, not secrets.
// Rows for other platforms are kept so the coverage report can list them.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DATA_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "data",
  "targets.json",
);

export type BoardProvider = "greenhouse" | "lever" | "ashby";

export interface BoardRef {
  provider: BoardProvider;
  token: string;
  company: string;
}

export interface TargetRef {
  company: string;
  platform: string;
  token: string | null;
  careersUrl: string | null;
}

const BOARD_PROVIDERS: readonly string[] = ["greenhouse", "lever", "ashby"];

export function isBoardProvider(platform: string): platform is BoardProvider {
  return BOARD_PROVIDERS.includes(platform);
}

export function loadTargets(): TargetRef[] {
  const raw = readFileSync(DATA_FILE, "utf8");
  return JSON.parse(raw) as TargetRef[];
}

export function boardsFromTargets(targets: readonly TargetRef[]): BoardRef[] {
  return targets.flatMap((target) =>
    isBoardProvider(target.platform) && target.token
      ? [
          {
            provider: target.platform,
            token: target.token,
            company: target.company,
          },
        ]
      : [],
  );
}

// Reads the company list the orchestrator passes in settings. Returns
// undefined when it is missing or empty, so the seed file is used instead.
export function parseTargets(raw: string | undefined): TargetRef[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    const rows = parsed.filter(
      (row): row is TargetRef =>
        !!row &&
        typeof row.company === "string" &&
        typeof row.platform === "string",
    );
    return rows.length > 0 ? rows : undefined;
  } catch {
    return undefined;
  }
}

export const TARGETS: readonly TargetRef[] = loadTargets();

export const BOARDS: readonly BoardRef[] = boardsFromTargets(TARGETS);
