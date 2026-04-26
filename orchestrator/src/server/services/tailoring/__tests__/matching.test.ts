import { describe, it, expect } from "vitest";
import {
  scoreBulletMatch,
  calculateOverallCoverage,
  classifyMatches,
} from "../matching";

describe("Matching & Scoring", () => {
  it("should score direct matches high (85-100%)", () => {
    const score = scoreBulletMatch(
      "Developed Python automation scripts for API testing",
      ["Python", "API testing", "automation"],
      "Python automation framework"
    );
    expect(score).toBeGreaterThanOrEqual(85);
  });

  it("should score transferable matches medium (70-85%)", () => {
    const score = scoreBulletMatch(
      "Built testing workflows for web services",
      ["Python", "embedded testing"],
      "Python automation for embedded systems"
    );
    expect(score).toBeGreaterThanOrEqual(70);
    expect(score).toBeLessThan(85);
  });

  it("should score adjacent matches low (60-70%)", () => {
    const score = scoreBulletMatch(
      "Improved CI/CD pipeline performance",
      ["embedded testing", "IoT"],
      "Test automation for IoT devices"
    );
    expect(score).toBeGreaterThanOrEqual(60);
    expect(score).toBeLessThan(70);
  });

  it("should score weak matches below 60%", () => {
    const score = scoreBulletMatch(
      "Managed customer relationships in sales",
      ["Python", "automation", "testing"],
      "Python automation testing"
    );
    expect(score).toBeLessThan(60);
  });

  it("should calculate coverage percentage correctly", () => {
    const scores = [90, 80, 70, 50, 40];
    const coverage = calculateOverallCoverage(scores, 60);
    expect(coverage).toBe(60); // 3 out of 5 above 60%
  });

  it("should classify matches into direct/transferable/adjacent", () => {
    const scores = [95, 87, 80, 65, 55];
    const breakdown = classifyMatches(scores);
    expect(breakdown.direct).toBe(2); // 95, 87
    expect(breakdown.transferable).toBe(2); // 80, 65
    expect(breakdown.adjacent).toBe(0); // none
  });

  it("should handle empty score array", () => {
    const coverage = calculateOverallCoverage([]);
    expect(coverage).toBe(0);

    const breakdown = classifyMatches([]);
    expect(breakdown.direct).toBe(0);
    expect(breakdown.transferable).toBe(0);
    expect(breakdown.adjacent).toBe(0);
  });
});
