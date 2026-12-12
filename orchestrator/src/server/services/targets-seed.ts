// Maps the company seed file (extractors/ats-boards/data/targets.json) onto
// watchlist entries, which are the one list the app reads. Pure helpers only;
// database access lives in repositories/watchlist.ts.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ATS_TYPES, type AtsType } from "@shared/types";

const here = dirname(fileURLToPath(import.meta.url));
export const SEED_TARGETS_PATH = join(
  here,
  "../../../../extractors/ats-boards/data/targets.json",
);

export interface SeedTarget {
  company: string;
  platform: string;
  token: string | null;
  careersUrl: string | null;
}

export interface WatchlistSeedRow {
  atsType: AtsType;
  companyName: string;
  careerUrl: string;
}

// Public job-board hosts for the three board platforms.
const BOARD_HOSTS: Record<
  string,
  { host: RegExp; url: (token: string) => string }
> = {
  greenhouse: {
    host: /(^|\.)greenhouse\.io$/i,
    url: (token) => `https://boards.greenhouse.io/${token}`,
  },
  lever: {
    host: /^jobs\.lever\.co$/i,
    url: (token) => `https://jobs.lever.co/${token}`,
  },
  ashby: {
    host: /^jobs\.ashbyhq\.com$/i,
    url: (token) => `https://jobs.ashbyhq.com/${token}`,
  },
};

const WORKDAY_HOST = /^[^.]+\.wd\d+\.myworkdayjobs\.com$/i;
const ICIMS_HOST = /\.icims\.com$/i;

export function isBoardPlatform(platform: string): boolean {
  return platform in BOARD_HOSTS;
}

// The public board address for a token, for example
// greenhouse + acme -> https://boards.greenhouse.io/acme.
export function boardUrlFor(platform: string, token: string): string | null {
  const board = BOARD_HOSTS[platform];
  return board ? board.url(token) : null;
}

// Reads the token back out of a board address. Returns null when the URL is
// not a board address for that platform.
export function boardTokenFromUrl(
  platform: string,
  url: string,
): string | null {
  const board = BOARD_HOSTS[platform];
  if (!board) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!board.host.test(parsed.hostname)) return null;
  const token = parsed.pathname.split("/").filter(Boolean)[0];
  return token || null;
}

export function isWorkdayBoardUrl(url: string): boolean {
  try {
    return WORKDAY_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function isIcimsBoardUrl(url: string): boolean {
  try {
    return ICIMS_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

// The seed file can name a platform the watchlist does not know (for example
// one scripts/detect-ats.ts found but JobOps has no extractor for). Those rows
// are stored as "unknown" so they never reach the database with an invalid type.
export function toAtsType(platform: string): AtsType {
  return (ATS_TYPES as readonly string[]).includes(platform)
    ? (platform as AtsType)
    : "unknown";
}

// Board platforms are stored with their board address, so the extractor can
// find the token. Other platforms keep their careers page.
export function seedToWatchlistRow(
  target: SeedTarget,
): WatchlistSeedRow | null {
  const boardUrl =
    isBoardPlatform(target.platform) && target.token
      ? boardUrlFor(target.platform, target.token)
      : null;
  const careerUrl = boardUrl ?? target.careersUrl;
  if (!careerUrl) return null;
  return {
    atsType: toAtsType(target.platform),
    companyName: target.company,
    careerUrl,
  };
}

export function loadSeedTargets(
  path: string = SEED_TARGETS_PATH,
): SeedTarget[] {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (row): row is SeedTarget =>
      !!row &&
      typeof row.company === "string" &&
      typeof row.platform === "string",
  );
}

export interface AtsTargetSetting {
  company: string;
  platform: string;
  token: string | null;
  careersUrl: string | null;
}

// The list the ATS-board extractor reads, built from enabled watchlist
// entries. Board platforms carry their token; others carry their URL.
export function toAtsTargets(
  entries: ReadonlyArray<{
    atsType: string;
    companyName: string;
    careerUrl: string;
  }>,
): AtsTargetSetting[] {
  return entries.map((entry) => {
    const token = isBoardPlatform(entry.atsType)
      ? boardTokenFromUrl(entry.atsType, entry.careerUrl)
      : null;
    return {
      company: entry.companyName,
      platform: entry.atsType,
      token,
      careersUrl: token ? null : entry.careerUrl,
    };
  });
}
