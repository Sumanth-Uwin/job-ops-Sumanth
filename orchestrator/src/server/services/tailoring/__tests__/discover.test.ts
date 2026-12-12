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

import { discoverExperiences } from "../discover";
import type { ResumeProfile } from "@shared/types";
import type { SuccessProfile, Gap } from "../types";

describe("discoverExperiences", () => {
  const mockProfile: ResumeProfile = {
    basics: { name: "John Doe", label: "Engineer", summary: "Experienced engineer" },
    sections: {
      experience: {
        items: [
          {
            id: "e1",
            company: "TechCorp",
            position: "Senior Engineer",
            location: "",
            date: "",
            visible: true,
            summary: "- Led backend services\n- Managed team",
          },
        ],
      },
    },
  };

  const mockSuccessProfile: SuccessProfile = {
    coreRequirements: [
      {
        requirement: "Python scripting",
        match: "direct",
        evidence: "Required in JD",
      },
    ],
    culturalFitSignals: ["leadership"],
    keyTerminology: ["automation"],
    roleArchetype: "QA Lead",
    overallFitVerdict: "reasonable_fit",
  };

  const mockGaps: Gap[] = [
    { gap: "Embedded systems testing", severity: "critical" },
    { gap: "IoT protocols", severity: "important" },
  ];

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("should return success with discoveries or empty array", async () => {
    mockCallJson.mockResolvedValue({
      success: true,
      data: {
        newExperiences: [
          {
            description: "Experience with IoT testing frameworks",
            bullet: "- Developed and maintained IoT testing automation frameworks",
            addressesGaps: ["IoT protocols"],
          },
        ],
      },
    });

    const result = await discoverExperiences(
      mockProfile,
      mockSuccessProfile,
      mockGaps
    );

    expect(result.success).toBe(true);
    expect(result.data).toBeDefined();
    expect(Array.isArray(result.data?.newExperiences)).toBe(true);
  });

  it("should return enrichedProfile matching input structure", async () => {
    mockCallJson.mockResolvedValue({
      success: true,
      data: {
        newExperiences: [],
      },
    });

    const result = await discoverExperiences(
      mockProfile,
      mockSuccessProfile,
      mockGaps
    );

    expect(result.success).toBe(true);
    expect(result.data?.enrichedProfile).toBeDefined();
    expect(result.data?.enrichedProfile.basics).toBeDefined();
    expect(result.data?.enrichedProfile.sections).toBeDefined();
  });

  it("should include original profile content in enrichedProfile", async () => {
    mockCallJson.mockResolvedValue({
      success: true,
      data: {
        newExperiences: [],
      },
    });

    const result = await discoverExperiences(
      mockProfile,
      mockSuccessProfile,
      mockGaps
    );

    expect(result.success).toBe(true);
    const enriched = result.data?.enrichedProfile;
    expect(enriched?.basics?.name).toBe("John Doe");
  });

  it("discovered experiences should address identified gaps", async () => {
    mockCallJson.mockResolvedValue({
      success: true,
      data: {
        newExperiences: [
          {
            description: "Embedded systems testing experience",
            bullet: "- Validated firmware across embedded platforms using automated testing",
            addressesGaps: ["Embedded systems testing"],
          },
          {
            description: "IoT protocol implementation",
            bullet: "- Implemented and tested IoT protocols for device communication",
            addressesGaps: ["IoT protocols", "Embedded systems testing"],
          },
        ],
      },
    });

    const result = await discoverExperiences(
      mockProfile,
      mockSuccessProfile,
      mockGaps
    );

    expect(result.success).toBe(true);
    result.data?.newExperiences.forEach((exp) => {
      expect(exp.description).toBeTruthy();
      expect(exp.bullet).toBeTruthy();
      expect(Array.isArray(exp.addressesGaps)).toBe(true);
    });
  });

  it("should handle empty gaps gracefully", async () => {
    const result = await discoverExperiences(
      mockProfile,
      mockSuccessProfile,
      []
    );

    expect(result.success).toBe(true);
    expect(result.data?.newExperiences).toEqual([]);
    expect(result.data?.enrichedProfile).toEqual(mockProfile);
  });

  it("should return enriched profile with discovered experiences", async () => {
    const mockDiscovered = [
      {
        description: "Testing experience",
        bullet: "- Automated testing workflows",
        addressesGaps: ["Embedded systems testing"],
      },
    ];

    mockCallJson.mockResolvedValue({
      success: true,
      data: {
        newExperiences: mockDiscovered,
      },
    });

    const result = await discoverExperiences(
      mockProfile,
      mockSuccessProfile,
      mockGaps
    );

    expect(result.success).toBe(true);
    expect(result.data?.newExperiences).toEqual(mockDiscovered);
    expect(result.data?.enrichedProfile).toBeDefined();
    expect(result.data?.enrichedProfile._discoveredExperiences).toBeDefined();
  });
});
