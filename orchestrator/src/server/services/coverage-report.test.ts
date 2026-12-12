import type { TargetOutcome } from "@shared/types/extractors";
import { describe, expect, it } from "vitest";
import { buildCoverageReport, formatCoverageSummary } from "./coverage-report";

const outcomes: TargetOutcome[] = [
  { company: "Wealthsimple", platform: "ashby", status: "ok", jobCount: 4 },
  {
    company: "TD",
    platform: "workday",
    status: "blocked",
    jobCount: 0,
    error: "429",
  },
  { company: "Acme", platform: "greenhouse", status: "empty", jobCount: 0 },
  {
    company: "Custom Bank",
    platform: "custom",
    status: "not_covered",
    jobCount: 0,
  },
  {
    company: "Beta",
    platform: "lever",
    status: "error",
    jobCount: 0,
    error: "HTTP 500",
  },
];

describe("buildCoverageReport", () => {
  it("counts each status", () => {
    const report = buildCoverageReport(outcomes);
    expect(report.totals).toEqual({
      ok: 1,
      empty: 1,
      blocked: 1,
      error: 1,
      not_covered: 1,
    });
  });

  it("lists problem targets first, then empty, then ok", () => {
    const report = buildCoverageReport(outcomes);
    expect(report.targets.map((t) => t.status)).toEqual([
      "blocked",
      "error",
      "not_covered",
      "empty",
      "ok",
    ]);
  });

  it("stamps the report with an ISO time", () => {
    const report = buildCoverageReport([], new Date("2026-12-05T10:00:00Z"));
    expect(report.generatedAt).toBe("2026-12-05T10:00:00.000Z");
    expect(report.totals.ok).toBe(0);
  });

  it("keeps the real result when two extractors report the same company", () => {
    const report = buildCoverageReport([
      {
        company: "Salesforce",
        platform: "workday",
        status: "not_covered",
        jobCount: 0,
      },
      {
        company: "Salesforce",
        platform: "workday",
        status: "ok",
        jobCount: 12,
      },
    ]);
    expect(report.targets).toEqual([
      expect.objectContaining({
        company: "Salesforce",
        status: "ok",
        jobCount: 12,
      }),
    ]);
    expect(report.totals.not_covered).toBe(0);
  });

  it("formats a one-line summary", () => {
    expect(formatCoverageSummary(buildCoverageReport(outcomes))).toBe(
      "ok 1, empty 1, blocked 1, error 1, not covered 1",
    );
  });
});
