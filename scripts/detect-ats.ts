// Finds which job platform sits behind each "custom" or "unknown" company in
// extractors/ats-boards/data/targets.json, so existing extractors can read it.
//
// Usage (from the repo root):
//   npx tsx scripts/detect-ats.ts            # dry run: prints what it found
//   npx tsx scripts/detect-ats.ts --write    # also updates targets.json
//   npx tsx scripts/detect-ats.ts --all      # re-check every row, not only custom/unknown
//
// --write saves a timestamped backup next to targets.json first.

import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface TargetRow {
  company: string;
  platform: string;
  token: string | null;
  careersUrl: string | null;
  [key: string]: unknown;
}

interface Detection {
  platform: string;
  token: string | null;
  careersUrl: string | null;
  // false = we know the platform but JobOps has no extractor for it yet.
  supported: boolean;
}

const TARGETS_FILE = join(
  process.cwd(),
  "extractors",
  "ats-boards",
  "data",
  "targets.json",
);
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const TIMEOUT_MS = 15_000;
const PAUSE_MS = 1_000;
const IGNORED_TOKENS = new Set(["embed", "api", "v1", "jobs", "job_board"]);

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function token(match: RegExpMatchArray | null): string | null {
  const value = match?.[1];
  if (!value || IGNORED_TOKENS.has(value.toLowerCase())) return null;
  return decodeURIComponent(value);
}

// Order matters: board platforms with public JSON come first, because a page
// can mention several platforms (e.g. an old Taleo link in the footer).
export function detect(haystack: string): Detection | null {
  const workday = haystack.match(
    /https?:\/\/([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([A-Za-z0-9_-]+)/,
  );
  if (workday) {
    return {
      platform: "workday",
      token: null,
      careersUrl: workday[0],
      supported: true,
    };
  }

  const greenhouse =
    token(haystack.match(/greenhouse\.io\/embed\/job_board(?:\/js)?\?for=([A-Za-z0-9_-]+)/)) ??
    token(haystack.match(/(?:job-)?boards(?:\.eu)?\.greenhouse\.io\/([A-Za-z0-9_-]+)/)) ??
    token(haystack.match(/boards-api\.greenhouse\.io\/v1\/boards\/([A-Za-z0-9_-]+)/));
  if (greenhouse) {
    return { platform: "greenhouse", token: greenhouse, careersUrl: null, supported: true };
  }

  const lever =
    token(haystack.match(/jobs\.(?:eu\.)?lever\.co\/([A-Za-z0-9_.-]+)/)) ??
    token(haystack.match(/api\.(?:eu\.)?lever\.co\/v0\/postings\/([A-Za-z0-9_.-]+)/));
  if (lever) {
    return { platform: "lever", token: lever, careersUrl: null, supported: true };
  }

  const ashby =
    token(haystack.match(/jobs\.ashbyhq\.com\/([A-Za-z0-9_.%-]+)/)) ??
    token(haystack.match(/posting-api\/job-board\/([A-Za-z0-9_.%-]+)/));
  if (ashby) {
    return { platform: "ashby", token: ashby, careersUrl: null, supported: true };
  }

  const icims = haystack.match(/https?:\/\/([a-z0-9-]+\.icims\.com)/i);
  if (icims) {
    return {
      platform: "icims",
      token: null,
      careersUrl: `https://${icims[1]}`,
      supported: true,
    };
  }

  const simple: Array<[RegExp, string, boolean]> = [
    [/jobs\.sap\.com|successfactors\.(?:com|eu)|rmkcdn\.successfactors/i, "successfactors", true],
    [/phenompeople\.com|phenom-cdn|"phenomVersion"/i, "phenom", true],
    [/\.avature\.net/i, "avature", true],
    [/talentbrew\.com|tbcdn\.talentbrew/i, "talentbrew", true],
    [/smartrecruiters\.com/i, "smartrecruiters", false],
    [/oraclecloud\.com\/hcmUI\/CandidateExperience/i, "oracle-hcm", false],
    [/\.taleo\.net/i, "taleo", false],
    [/bamboohr\.com\/careers|\.bamboohr\.com\/jobs/i, "bamboohr", false],
    [/apply\.workable\.com|workable\.com\/api/i, "workable", false],
    [/\.recruitee\.com/i, "recruitee", false],
    [/jobvite\.com/i, "jobvite", false],
    [/ultipro\.com|ukg\.net/i, "ukg", false],
  ];
  for (const [pattern, platform, supported] of simple) {
    if (pattern.test(haystack)) {
      return { platform, token: null, careersUrl: null, supported };
    }
  }

  return null;
}

async function fetchPage(url: string): Promise<{ finalUrl: string; html: string }> {
  const response = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return { finalUrl: response.url, html: await response.text() };
}

async function main(): Promise<void> {
  const write = process.argv.includes("--write");
  const all = process.argv.includes("--all");

  const rows = JSON.parse(readFileSync(TARGETS_FILE, "utf8")) as TargetRow[];
  const todo = rows.filter(
    (row) => all || row.platform === "custom" || row.platform === "unknown",
  );

  const report = {
    detected: 0,
    unsupported: 0,
    notFound: 0,
    noUrl: 0,
    failed: 0,
  };

  for (const [i, row] of todo.entries()) {
    const label = `[${i + 1}/${todo.length}] ${row.company}`;
    if (!row.careersUrl) {
      report.noUrl += 1;
      console.log(`${label}: no careersUrl, fill it in by hand`);
      continue;
    }

    try {
      const { finalUrl, html } = await fetchPage(row.careersUrl);
      // The redirect target often names the platform even when the HTML
      // is an empty JavaScript shell.
      const found = detect(`${finalUrl}\n${html}`);

      if (!found) {
        report.notFound += 1;
        console.log(`${label}: nothing found (keep as custom; Firecrawl candidate)`);
      } else {
        if (found.supported) report.detected += 1;
        else report.unsupported += 1;
        console.log(
          `${label}: ${found.platform}${found.token ? ` token=${found.token}` : ""}` +
            `${found.careersUrl ? ` url=${found.careersUrl}` : ""}` +
            `${found.supported ? "" : " (no JobOps extractor yet)"}`,
        );
        if (write && found.supported) {
          row.platform = found.platform;
          row.token = found.token ?? row.token;
          row.careersUrl = found.careersUrl ?? row.careersUrl;
          row.detectedAt = new Date().toISOString();
        }
      }
    } catch (error) {
      report.failed += 1;
      console.log(
        `${label}: fetch failed (${error instanceof Error ? error.message : String(error)})`,
      );
    }

    await sleep(PAUSE_MS);
  }

  console.log("\nSummary:", report);

  if (write) {
    const backup = `${TARGETS_FILE}.backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    copyFileSync(TARGETS_FILE, backup);
    writeFileSync(TARGETS_FILE, `${JSON.stringify(rows, null, 2)}\n`);
    console.log(`Updated ${TARGETS_FILE} (backup: ${backup})`);
  } else {
    console.log("Dry run. Re-run with --write to update targets.json.");
  }
}

if (process.argv[1]?.endsWith("detect-ats.ts")) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
