import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the modelSelection to avoid database calls
vi.mock("../../modelSelection", () => ({
  resolveLlmModel: vi.fn().mockResolvedValue("google/gemini-2-flash"),
}));

// Mock the LLM service to avoid database/API calls in tests
const mockCallJson = vi.fn();
vi.mock("../../llm/service", () => {
  return {
    LlmService: class {
      getProvider() {
        return "openrouter";
      }
      callJson = mockCallJson;
    },
  };
});

import { analyzeJobDescription } from "../analyze";

describe("analyzeJobDescription", () => {
  const mockJD = `
    We seek a QA Engineer with:
    - 3+ years test automation experience
    - Strong Python and JavaScript knowledge
    - Experience with CI/CD pipelines
    - Embedded systems testing background
    Preferred: Oscilloscope experience, C language knowledge
  `;

  const mockSuccessProfile = {
    coreRequirements: [
      {
        requirement: "3+ years test automation experience",
        match: "hard_gap" as const,
        evidence: "Not explicitly mentioned in typical resumes",
      },
      {
        requirement: "Python knowledge",
        match: "direct" as const,
        evidence: "Common in QA engineer backgrounds",
      },
      {
        requirement: "JavaScript knowledge",
        match: "transferable" as const,
        evidence: "Can be learned with web testing experience",
      },
      {
        requirement: "CI/CD experience",
        match: "adjacent" as const,
        evidence: "Related to testing but different focus",
      },
    ],
    culturalFitSignals: ["attention to detail", "continuous learning"],
    keyTerminology: ["QA", "test automation", "CI/CD", "Python", "JavaScript"],
    roleArchetype: "QA Engineer",
    overallFitVerdict: "reasonable_fit" as const,
  };

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("should return success with successProfile when analysis succeeds", async () => {
    mockCallJson.mockResolvedValue({
      success: true,
      data: mockSuccessProfile,
    });

    const result = await analyzeJobDescription(mockJD);

    expect(result.success).toBe(true);
    expect(result.data).toBeDefined();
    expect(result.data?.successProfile).toBeDefined();
    expect(result.data?.successProfile.coreRequirements.length).toBeGreaterThan(0);
    expect(
      ["strong_fit", "reasonable_fit", "weak_fit", "not_viable"].includes(
        result.data?.successProfile.overallFitVerdict || ""
      )
    ).toBe(true);
  });

  it("should extract core requirements with classifications", async () => {
    mockCallJson.mockResolvedValue({
      success: true,
      data: mockSuccessProfile,
    });

    const result = await analyzeJobDescription(mockJD);

    expect(result.success).toBe(true);
    const reqs = result.data?.successProfile.coreRequirements || [];
    expect(reqs.length).toBeGreaterThan(0);

    // All requirements should have a match classification
    reqs.forEach((req) => {
      expect(["direct", "transferable", "adjacent", "hard_gap"]).toContain(
        req.match
      );
      expect(req.requirement).toBeTruthy();
      expect(req.evidence).toBeTruthy();
    });
  });

  it("should extract key terminology from JD", async () => {
    mockCallJson.mockResolvedValue({
      success: true,
      data: mockSuccessProfile,
    });

    const result = await analyzeJobDescription(mockJD);

    expect(result.success).toBe(true);
    expect(result.data?.successProfile.keyTerminology.length).toBeGreaterThan(0);
  });

  it("should identify gaps with severity", async () => {
    mockCallJson.mockResolvedValue({
      success: true,
      data: mockSuccessProfile,
    });

    const result = await analyzeJobDescription(mockJD);

    expect(result.success).toBe(true);
    expect(result.data?.gaps).toBeDefined();

    result.data?.gaps.forEach((gap) => {
      expect(["critical", "important", "nice_to_have"]).toContain(gap.severity);
      expect(gap.gap).toBeTruthy();
    });
  });

  it("should return error if LLM fails", async () => {
    mockCallJson.mockResolvedValue({
      success: false,
      error: "LLM API key not configured",
    });

    const result = await analyzeJobDescription("");

    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.data).toBeUndefined();
  });
});
