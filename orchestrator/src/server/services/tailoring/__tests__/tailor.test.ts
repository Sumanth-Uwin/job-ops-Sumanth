import { describe, it, expect, vi, beforeEach } from "vitest";
import { tailorResume } from "../tailor";
import type { ResumeProfile } from "@shared/types";
import type { SuccessProfile } from "../types";

// Mock the modelSelection to avoid database calls
vi.mock("../../modelSelection", () => ({
  resolveLlmModel: vi.fn().mockResolvedValue("google/gemini-2-flash"),
}));

// Mock the writing style to avoid database calls
vi.mock("../../writing-style", () => ({
  getWritingStyle: vi.fn().mockResolvedValue({
    tone: "professional",
    formality: "formal",
    summaryMaxWords: 100,
    maxKeywordsPerSkill: 5,
  }),
}));

// Mock the output language to avoid database calls
vi.mock("../../output-language", () => ({
  resolveWritingOutputLanguage: vi.fn().mockReturnValue({ language: "en" }),
  getWritingLanguageLabel: vi.fn().mockReturnValue("English"),
}));

// Mock the prompt templates
vi.mock("../../prompt-templates", () => ({
  getEffectivePromptTemplate: vi.fn().mockResolvedValue(
    "You are an expert resume writer. Your job is to tailor a candidate's resume for a specific job application using only facts from their profile — never fabricating experience.\n\nJOB DESCRIPTION:\n{{jobDescription}}\n\nCANDIDATE PROFILE (source of truth — every bullet here is factual):\n{{profileJson}}\n\nReturn JSON with headline, summary, skills, and experience fields."
  ),
  renderPromptTemplate: vi.fn((template, tokens) => {
    let result = template;
    Object.entries(tokens).forEach(([key, value]) => {
      result = result.replace(new RegExp(`{{${key}}}`, "g"), String(value || ""));
    });
    return result;
  }),
}));

// Mock the LLM service to avoid API calls in tests
const mockCallJson = vi.fn();
vi.mock("../../llm/service", () => {
  return {
    LlmService: class {
      getProvider() {
        return "anthropic";
      }
      callJson = mockCallJson;
    },
  };
});

// Mock the infra logger to avoid side effects
vi.mock("@infra/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

describe("tailorResume", () => {
  beforeEach(() => {
    mockCallJson.mockResolvedValue({
      success: true,
      data: {
        headline: "Backend Engineer",
        summary:
          "Experienced Python developer with strong REST API expertise. Proven track record of leading backend teams and delivering high-availability systems.",
        skills: [
          {
            name: "Backend",
            keywords: [
              "Python",
              "REST APIs",
              "microservices",
              "API design",
              "systems design",
            ],
          },
        ],
        experience: [
          {
            company: "TechCorp",
            position: "Senior Engineer",
            summary:
              "- Built and maintained REST APIs in Python handling 1M+ daily requests\n- Led backend team of 5 engineers through microservices migration\n- Achieved 99.9% uptime SLA for critical services",
          },
        ],
      },
    });
  });
  const mockProfile: ResumeProfile = {
    basics: {
      name: "John Doe",
      label: "Software Engineer",
      summary: "Experienced engineer",
    },
    sections: {
      skills: {
        items: [
          { id: "s1", name: "Backend", description: "", level: 0, keywords: ["Python", "REST APIs"], visible: true },
        ],
      },
      experience: {
        items: [
          {
            id: "e1",
            company: "TechCorp",
            position: "Senior Engineer",
            location: "",
            date: "",
            visible: true,
            summary:
              "- Built REST APIs in Python\n- Led backend team of 5\n- 99.9% uptime SLA",
          },
        ],
      },
    },
  };

  const mockSuccessProfile: SuccessProfile = {
    coreRequirements: [
      {
        requirement: "Python REST API development",
        match: "direct",
        evidence: "Candidate has experience",
      },
    ],
    culturalFitSignals: ["leadership"],
    keyTerminology: ["REST APIs", "microservices"],
    roleArchetype: "Backend Engineer",
    overallFitVerdict: "strong_fit",
  };

  const mockJD = `
    Seeking Backend Engineer with:
    - Strong Python REST API experience
    - Leadership experience
    - Microservices architecture knowledge
  `;

  it("should return success with tailored content", async () => {
    const result = await tailorResume(
      mockProfile,
      mockJD,
      mockSuccessProfile
    );

    expect(result.success).toBe(true);
    expect(result.data).toBeDefined();
    expect(result.data?.headline).toBeTruthy();
    expect(result.data?.summary).toBeTruthy();
    expect(result.data?.skills).toBeDefined();
    expect(result.data?.experience).toBeDefined();
  });

  it("should include matchingAnalysis with coverage and breakdown", async () => {
    const result = await tailorResume(
      mockProfile,
      mockJD,
      mockSuccessProfile
    );

    expect(result.success).toBe(true);
    expect(result.data?.matchingAnalysis).toBeDefined();
    expect(result.data?.matchingAnalysis.overallCoverage).toBeGreaterThanOrEqual(0);
    expect(result.data?.matchingAnalysis.overallCoverage).toBeLessThanOrEqual(100);
    expect(result.data?.matchingAnalysis.matchBreakdown).toBeDefined();
    expect(result.data?.matchingAnalysis.unaddressedGaps).toBeDefined();
  });

  it("should reframe experience to match JD terminology", async () => {
    const result = await tailorResume(
      mockProfile,
      mockJD,
      mockSuccessProfile
    );

    expect(result.success).toBe(true);
    const expSummary = result.data?.experience?.[0]?.summary || "";
    expect(expSummary).toBeTruthy();
    expect(expSummary.toLowerCase()).toMatch(
      /rest|api|microservice|python|leadership/
    );
  });

  it("should provide recommendation based on coverage", async () => {
    const result = await tailorResume(
      mockProfile,
      mockJD,
      mockSuccessProfile
    );

    expect(result.success).toBe(true);
    expect(result.data?.matchingAnalysis.recommendation).toBeTruthy();
  });
});
