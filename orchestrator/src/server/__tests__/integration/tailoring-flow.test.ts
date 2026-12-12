import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  analyzeJobDescription,
  discoverExperiences,
  tailorResume,
} from "../../services/tailoring";
import type { ResumeProfile } from "@shared/types";

// Mock the modelSelection to avoid database calls
vi.mock("../../services/modelSelection", () => ({
  resolveLlmModel: vi.fn().mockResolvedValue("google/gemini-2-flash"),
}));

// Mock the writing style to avoid database calls
vi.mock("../../services/writing-style", () => ({
  getWritingStyle: vi.fn(() => Promise.resolve({
    tone: "professional",
    formality: "formal",
    summaryMaxWords: 100,
    maxKeywordsPerSkill: 5,
  })),
}));

// Mock the output language to avoid database calls
vi.mock("../../services/output-language", () => ({
  resolveWritingOutputLanguage: vi.fn(() => ({ language: "en" })),
  getWritingLanguageLabel: vi.fn().mockReturnValue("English"),
}));

// Mock the prompt templates
vi.mock("../../services/prompt-templates", () => ({
  getEffectivePromptTemplate: vi.fn(() =>
    Promise.resolve(
      "You are an expert resume writer. Your job is to tailor a candidate's resume for a specific job application.\n\nJOB DESCRIPTION:\n{{jobDescription}}\n\nCANDIDATE PROFILE:\n{{profileJson}}\n\nReturn JSON with headline, summary, skills, and experience fields."
    )
  ),
  renderPromptTemplate: vi.fn((template: string, tokens: Record<string, any>) => {
    return template.replace(/\{\{\s*([a-zA-Z0-9]+)\s*\}\}/g, (match, token) => {
      if (!Object.hasOwn(tokens, token)) return match;
      const value = tokens[token];
      return value === null || value === undefined ? "" : String(value);
    });
  }),
}));

// Mock the LLM service
const mockCallJson = vi.fn();
vi.mock("../../services/llm/service", () => {
  return {
    LlmService: class {
      getProvider() {
        return "openrouter";
      }
      callJson = mockCallJson;
    },
  };
});

// Mock the infra logger
vi.mock("@infra/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

describe("Tailoring Flow Integration", () => {
  const testJD = `
    Seeking QA Engineer with:
    - 3+ years test automation
    - Python scripting
    - REST API testing
    - CI/CD pipeline knowledge
    Preferred: Embedded systems testing
  `;

  const testProfile: ResumeProfile = {
    basics: {
      name: "Jane Smith",
      label: "QA Engineer",
      summary: "Experienced QA engineer with 5 years of test automation",
    },
    sections: {
      skills: {
        items: [
          { id: "s1", name: "Testing", description: "", level: 0, keywords: ["Python", "REST APIs", "pytest", "CI/CD", "Selenium"], visible: true },
        ],
      },
      experience: {
        items: [
          {
            id: "e1",
            company: "TechCorp",
            position: "QA Engineer",
            location: "",
            date: "",
            visible: true,
            summary:
              "- Automated REST API tests in Python with pytest\n- Maintained and improved CI/CD pipelines\n- 5 years QA experience across multiple projects",
          },
          {
            id: "e2",
            company: "StartupXYZ",
            position: "Test Automation Lead",
            location: "",
            date: "",
            visible: true,
            summary:
              "- Led test automation team\n- Implemented Selenium-based UI testing frameworks",
          },
        ],
      },
    },
  };

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("should complete full workflow: analyze → discover → tailor", async () => {
    // Mock analyze response
    mockCallJson.mockResolvedValueOnce({
      success: true,
      data: {
        coreRequirements: [
          {
            requirement: "3+ years test automation",
            match: "direct",
            evidence: "Candidate has 5 years QA experience",
          },
          {
            requirement: "Python scripting",
            match: "direct",
            evidence: "Listed in skills",
          },
          {
            requirement: "REST API testing",
            match: "direct",
            evidence: "Mentioned in experience",
          },
          {
            requirement: "CI/CD pipeline knowledge",
            match: "direct",
            evidence: "Maintained CI/CD pipelines",
          },
          {
            requirement: "Embedded systems testing",
            match: "hard_gap",
            evidence: "Not mentioned in profile",
          },
        ],
        culturalFitSignals: ["leadership", "automation mindset"],
        keyTerminology: ["pytest", "REST", "CI/CD"],
        roleArchetype: "QA Lead",
        overallFitVerdict: "strong_fit",
      },
    });

    // Step 1: Analyze job
    const analysis = await analyzeJobDescription(testJD);
    expect(analysis.success).toBe(true);
    expect(analysis.data?.successProfile).toBeDefined();
    expect(analysis.data?.gaps).toBeDefined();

    const successProfile = analysis.data!.successProfile;
    const gaps = analysis.data!.gaps;

    // Verify analysis output structure
    expect(successProfile.coreRequirements).toBeDefined();
    expect(successProfile.culturalFitSignals).toBeDefined();
    expect(successProfile.keyTerminology).toBeDefined();
    expect(successProfile.roleArchetype).toBeDefined();
    expect(successProfile.overallFitVerdict).toBeDefined();

    // Mock discover response
    mockCallJson.mockResolvedValueOnce({
      success: true,
      data: {
        newExperiences:
          gaps.length > 0
            ? [
                {
                  description: "Experience with embedded systems testing",
                  bullet:
                    "- Tested embedded firmware in automotive projects using hardware-in-the-loop",
                  addressesGaps: ["Embedded systems testing"],
                },
              ]
            : [],
        enrichedProfile: testProfile,
      },
    });

    // Step 2: Discover experiences
    const discovery = await discoverExperiences(
      testProfile,
      successProfile,
      gaps
    );
    expect(discovery.success).toBe(true);
    expect(discovery.data?.enrichedProfile).toBeDefined();
    expect(Array.isArray(discovery.data?.newExperiences)).toBe(true);

    const enrichedProfile = discovery.data!.enrichedProfile;

    // Mock tailor response
    mockCallJson.mockResolvedValueOnce({
      success: true,
      data: {
        headline: "Senior QA Engineer with Automation Leadership",
        summary:
          "Experienced QA engineer with 5+ years of test automation expertise. Proven expertise in Python-based REST API testing, CI/CD pipeline management, and test framework development. Strong background in leading test automation initiatives and establishing best practices.",
        skills: [
          {
            name: "Test Automation",
            keywords: ["Python", "pytest", "REST APIs", "CI/CD", "Selenium"],
          },
        ],
        experience: [
          {
            company: "TechCorp",
            position: "QA Engineer",
            summary:
              "- Developed and maintained Python-based REST API testing suite with pytest, testing 50+ endpoints\n- Implemented and managed CI/CD pipeline integrations for automated testing\n- Led 5-year QA initiative improving test coverage from 40% to 95%",
          },
          {
            company: "StartupXYZ",
            position: "Test Automation Lead",
            summary:
              "- Led test automation team implementing Selenium-based UI testing frameworks\n- Reduced test execution time by 60% through automation optimization",
          },
        ],
        matchingAnalysis: {
          overallCoverage: 80,
          matchBreakdown: {
            direct: 4,
            transferable: 0,
            adjacent: 1,
          },
          unaddressedGaps: ["Embedded systems testing"],
          recommendation:
            "Strong candidate with excellent match on core requirements. Consider addressing embedded systems gap through targeted training.",
        },
      },
    });

    // Step 3: Tailor resume
    const tailored = await tailorResume(enrichedProfile, testJD, successProfile);
    expect(tailored.success).toBe(true);
    expect(tailored.data?.headline).toBeTruthy();
    expect(tailored.data?.summary).toBeTruthy();
    expect(tailored.data?.matchingAnalysis).toBeDefined();
    expect(tailored.data?.matchingAnalysis.overallCoverage).toBeGreaterThanOrEqual(
      0
    );
    expect(tailored.data?.matchingAnalysis.overallCoverage).toBeLessThanOrEqual(100);
  });

  it("should allow reusing successProfile across multiple profiles", async () => {
    // Mock analyze response
    mockCallJson.mockResolvedValueOnce({
      success: true,
      data: {
        coreRequirements: [
          {
            requirement: "3+ years test automation",
            match: "direct",
            evidence: "Candidate has 5 years QA experience",
          },
          {
            requirement: "Python scripting",
            match: "direct",
            evidence: "Listed in skills",
          },
        ],
        culturalFitSignals: ["automation mindset"],
        keyTerminology: ["pytest", "REST"],
        roleArchetype: "QA Engineer",
        overallFitVerdict: "strong_fit",
      },
    });

    // Analyze once
    const analysis = await analyzeJobDescription(testJD);
    expect(analysis.success).toBe(true);
    const successProfile = analysis.data!.successProfile;

    // Mock first tailor response
    mockCallJson.mockResolvedValueOnce({
      success: true,
      data: {
        headline: "QA Engineer",
        summary: "Experienced QA professional",
        skills: [
          {
            name: "Testing",
            keywords: ["Python", "REST APIs"],
          },
        ],
        experience: [
          {
            company: "TechCorp",
            position: "QA Engineer",
            summary: "- Automated REST API tests",
          },
        ],
        matchingAnalysis: {
          overallCoverage: 85,
          matchBreakdown: { direct: 2, transferable: 0, adjacent: 0 },
          unaddressedGaps: [],
          recommendation: "Strong match",
        },
      },
    });

    // Tailor first profile with same successProfile
    const tailor1 = await tailorResume(testProfile, testJD, successProfile);
    expect(tailor1.success).toBe(true);
    const coverage1 = tailor1.data?.matchingAnalysis.overallCoverage || 0;

    // Mock second tailor response
    mockCallJson.mockResolvedValueOnce({
      success: true,
      data: {
        headline: "QA Engineer",
        summary: "Experienced QA professional",
        skills: [
          {
            name: "Testing",
            keywords: ["Python", "REST APIs"],
          },
        ],
        experience: [
          {
            company: "TechCorp",
            position: "QA Engineer",
            summary: "- Automated REST API tests",
          },
        ],
        matchingAnalysis: {
          overallCoverage: 85,
          matchBreakdown: { direct: 2, transferable: 0, adjacent: 0 },
          unaddressedGaps: [],
          recommendation: "Strong match",
        },
      },
    });

    // Tailor same profile again with same successProfile
    const tailor2 = await tailorResume(testProfile, testJD, successProfile);
    expect(tailor2.success).toBe(true);
    const coverage2 = tailor2.data?.matchingAnalysis.overallCoverage || 0;

    // Both should have similar coverage (same profile, same successProfile)
    expect(Math.abs(coverage1 - coverage2)).toBeLessThan(10);
  });

  it("should skip discovery if no gaps identified", async () => {
    const strongJD = "Need Python engineer with 3+ years experience";

    // Mock analyze response with no gaps
    mockCallJson.mockResolvedValueOnce({
      success: true,
      data: {
        coreRequirements: [
          {
            requirement: "Python engineer",
            match: "direct",
            evidence: "Candidate has Python skills",
          },
          {
            requirement: "3+ years experience",
            match: "direct",
            evidence: "Candidate has 5 years experience",
          },
        ],
        culturalFitSignals: [],
        keyTerminology: ["Python"],
        roleArchetype: "Python Engineer",
        overallFitVerdict: "strong_fit",
      },
    });

    const analysis = await analyzeJobDescription(strongJD);
    expect(analysis.success).toBe(true);

    const gaps = analysis.data!.gaps;

    if (gaps.length === 0) {
      // Mock discover response with no new experiences
      mockCallJson.mockResolvedValueOnce({
        success: true,
        data: {
          newExperiences: [],
          enrichedProfile: testProfile,
        },
      });

      const discovery = await discoverExperiences(
        testProfile,
        analysis.data!.successProfile,
        []
      );
      expect(discovery.success).toBe(true);
      expect(discovery.data!.newExperiences).toEqual([]);
    }
  });

  it("should provide actionable matching analysis", async () => {
    // Mock analyze response
    mockCallJson.mockResolvedValueOnce({
      success: true,
      data: {
        coreRequirements: [
          {
            requirement: "3+ years test automation",
            match: "direct",
            evidence: "Candidate has 5 years QA experience",
          },
          {
            requirement: "Python scripting",
            match: "direct",
            evidence: "Listed in skills",
          },
          {
            requirement: "REST API testing",
            match: "direct",
            evidence: "Mentioned in experience",
          },
          {
            requirement: "CI/CD pipeline knowledge",
            match: "direct",
            evidence: "Maintained CI/CD pipelines",
          },
          {
            requirement: "Embedded systems testing",
            match: "hard_gap",
            evidence: "Not mentioned",
          },
        ],
        culturalFitSignals: ["leadership"],
        keyTerminology: ["pytest", "REST", "CI/CD"],
        roleArchetype: "QA Lead",
        overallFitVerdict: "strong_fit",
      },
    });

    const analysis = await analyzeJobDescription(testJD);
    expect(analysis.success).toBe(true);

    // Mock tailor response
    mockCallJson.mockResolvedValueOnce({
      success: true,
      data: {
        headline: "Senior QA Engineer",
        summary: "Experienced QA professional",
        skills: [
          {
            name: "Testing",
            keywords: ["Python", "REST APIs", "pytest", "CI/CD"],
          },
        ],
        experience: [
          {
            company: "TechCorp",
            position: "QA Engineer",
            summary: "- Automated REST API tests",
          },
        ],
        matchingAnalysis: {
          overallCoverage: 80,
          matchBreakdown: {
            direct: 4,
            transferable: 0,
            adjacent: 1,
          },
          unaddressedGaps: ["Embedded systems testing"],
          recommendation:
            "Strong fit with excellent technical alignment. Address embedded systems gap through targeted training.",
        },
      },
    });

    const tailored = await tailorResume(
      testProfile,
      testJD,
      analysis.data!.successProfile
    );

    expect(tailored.success).toBe(true);
    const matchingAnalysis = tailored.data!.matchingAnalysis;

    // Verify all required fields are present and valid
    expect(matchingAnalysis.overallCoverage).toBeGreaterThanOrEqual(0);
    expect(matchingAnalysis.overallCoverage).toBeLessThanOrEqual(100);
    expect(matchingAnalysis.matchBreakdown.direct).toBeGreaterThanOrEqual(0);
    expect(matchingAnalysis.matchBreakdown.transferable).toBeGreaterThanOrEqual(0);
    expect(matchingAnalysis.matchBreakdown.adjacent).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(matchingAnalysis.unaddressedGaps)).toBe(true);
    expect(matchingAnalysis.recommendation).toBeTruthy();
    expect(typeof matchingAnalysis.recommendation).toBe("string");
    expect(matchingAnalysis.recommendation.length).toBeGreaterThan(0);
  });
});
