// Coverage report: what each target returned in the last run. Problem targets
// (blocked, error, not covered) sort first, so the gaps are easy to see.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getDataDir } from "@server/config/dataDir";
import type { TargetOutcome, TargetStatus } from "@shared/types/extractors";

export interface CoverageReport {
  generatedAt: string;
  totals: Record<TargetStatus, number>;
  targets: TargetOutcome[];
}

const STATUS_ORDER: Record<TargetStatus, number> = {
  blocked: 0,
  error: 1,
  not_covered: 2,
  empty: 3,
  ok: 4,
};

// One row per company and platform. When two extractors report the same
// company, the real result (anything but not_covered) wins.
function dedupeOutcomes(outcomes: readonly TargetOutcome[]): TargetOutcome[] {
  const byKey = new Map<string, TargetOutcome>();
  for (const outcome of outcomes) {
    const key = `${outcome.platform}|${outcome.company.toLowerCase()}`;
    const existing = byKey.get(key);
    if (
      !existing ||
      (existing.status === "not_covered" && outcome.status !== "not_covered")
    ) {
      byKey.set(key, outcome);
    }
  }
  return [...byKey.values()];
}

export function buildCoverageReport(
  outcomes: readonly TargetOutcome[],
  generatedAt: Date = new Date(),
): CoverageReport {
  const unique = dedupeOutcomes(outcomes);
  const totals: Record<TargetStatus, number> = {
    ok: 0,
    empty: 0,
    blocked: 0,
    error: 0,
    not_covered: 0,
  };
  for (const outcome of unique) {
    totals[outcome.status] += 1;
  }

  const targets = [...unique].sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      a.company.localeCompare(b.company),
  );

  return { generatedAt: generatedAt.toISOString(), totals, targets };
}

export function formatCoverageSummary(report: CoverageReport): string {
  const { totals } = report;
  return `ok ${totals.ok}, empty ${totals.empty}, blocked ${totals.blocked}, error ${totals.error}, not covered ${totals.not_covered}`;
}

export async function writeCoverageReport(
  outcomes: readonly TargetOutcome[],
): Promise<{ path: string; report: CoverageReport }> {
  const report = buildCoverageReport(outcomes);
  const dir = join(getDataDir(), "coverage");
  await mkdir(dir, { recursive: true });
  const path = join(dir, "latest.json");
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return { path, report };
}
