import { describe, it, expect } from "vitest";
import type {
  SuccessProfile,
  Gap,
  TailoredData,
  MatchingAnalysis,
  CoreRequirement,
  DiscoveredExperience,
  AnalyzeJobResponse,
  DiscoverExperiencesResponse,
  TailorResumeResponse,
} from "../types";

describe("Types", () => {
  it("should have SuccessProfile type with required fields", () => {
    const profile: SuccessProfile = {
      coreRequirements: [
        {
          requirement: "3+ years experience",
          match: "direct",
          evidence: "Candidate has 5 years",
        },
      ],
      culturalFitSignals: ["teamwork"],
      keyTerminology: ["Python", "REST"],
      roleArchetype: "Backend Engineer",
      overallFitVerdict: "strong_fit",
    };
    expect(profile.coreRequirements).toHaveLength(1);
    expect(profile.overallFitVerdict).toBe("strong_fit");
  });

  it("should have Gap type with required fields", () => {
    const gap: Gap = {
      gap: "Embedded systems knowledge",
      severity: "critical",
    };
    expect(gap.severity).toBe("critical");
  });

  it("should have MatchingAnalysis with breakdown", () => {
    const analysis: MatchingAnalysis = {
      overallCoverage: 82,
      matchBreakdown: { direct: 45, transferable: 25, adjacent: 12 },
      unaddressedGaps: ["C language"],
      recommendation: "Strong fit",
    };
    expect(analysis.overallCoverage).toBe(82);
    expect(analysis.matchBreakdown.direct).toBe(45);
  });

  it("should have DiscoveredExperience with gaps array", () => {
    const exp: DiscoveredExperience = {
      description: "Python automation experience",
      bullet: "- Built Python automation framework",
      addressesGaps: ["Python scripting", "automation"],
    };
    expect(exp.addressesGaps).toHaveLength(2);
    expect(exp.bullet).toBeTruthy();
  });
});
