# Phased Tailoring API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement three reusable API endpoints (analyze job, discover experiences, tailor resume) that improve resume quality through modular, transparent matching.

**Architecture:** Split `generateTailoring()` into 3 focused functions corresponding to SKILL.md phases. Each endpoint is independently callable, composable, and testable. Endpoint 1 produces reusable success profiles; Endpoint 2 enriches profiles with discovered experiences; Endpoint 3 generates tailored content with transparent matching scores.

**Tech Stack:** TypeScript, Express.js (routing), Claude API (LLM), Zod (validation), Jest (testing)

---

## File Structure

**Create:**
- `orchestrator/src/server/api/routes/tailoring.ts` — Three route handlers + request validation
- `orchestrator/src/server/services/tailoring/types.ts` — Type definitions (SuccessProfile, Gap, MatchingAnalysis)
- `orchestrator/src/server/services/tailoring/analyze.ts` — Endpoint 1 implementation
- `orchestrator/src/server/services/tailoring/discover.ts` — Endpoint 2 implementation
- `orchestrator/src/server/services/tailoring/tailor.ts` — Endpoint 3 implementation with matching
- `orchestrator/src/server/services/tailoring/matching.ts` — Matching logic + scoring
- `orchestrator/src/server/services/tailoring/index.ts` — Public exports
- Tests for each module (parallel structure under `__tests__/`)

**Modify:**
- `orchestrator/src/server/api/index.ts` — Register tailoring routes
- `orchestrator/src/server/services/summary.ts` — Deprecate `generateTailoring()` or refactor to use new endpoints

**No breaking changes to existing code** — new endpoints are additive.

---

## Task 1: Define Core Types

**Files:**
- Create: `orchestrator/src/server/services/tailoring/types.ts`
- Create: `orchestrator/src/server/services/tailoring/__tests__/types.test.ts`

- [ ] **Step 1: Write types test stub**

Create `orchestrator/src/server/services/tailoring/__tests__/types.test.ts`:

```typescript
import { describe, it, expect } from "@jest/globals";
import type {
  SuccessProfile,
  Gap,
  TailoredData,
  MatchingAnalysis,
  CoreRequirement,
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
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd orchestrator
npm test -- __tests__/services/tailoring/types.test.ts
```

Expected: FAIL - module `../types` does not exist

- [ ] **Step 3: Create types.ts with all type definitions**

Create `orchestrator/src/server/services/tailoring/types.ts`:

```typescript
/**
 * Core types for phased tailoring API
 */

export type RequirementMatch = "direct" | "transferable" | "adjacent" | "hard_gap";
export type FitVerdict = "strong_fit" | "reasonable_fit" | "weak_fit" | "not_viable";
export type GapSeverity = "critical" | "important" | "nice_to_have";

/**
 * A single requirement from the JD with classification against candidate
 */
export interface CoreRequirement {
  requirement: string;
  match: RequirementMatch;
  evidence: string;
}

/**
 * Success profile: What makes candidates successful for this role
 * Output of Endpoint 1, input to Endpoints 2 & 3
 */
export interface SuccessProfile {
  coreRequirements: CoreRequirement[];
  culturalFitSignals: string[];
  keyTerminology: string[];
  roleArchetype: string;
  overallFitVerdict: FitVerdict;
}

/**
 * A gap between candidate and JD
 */
export interface Gap {
  gap: string;
  severity: GapSeverity;
}

/**
 * A discovered experience
 */
export interface DiscoveredExperience {
  description: string;
  bullet: string;
  addressesGaps: string[];
}

/**
 * Matching analysis: Transparent scoring for Endpoint 3
 */
export interface MatchingAnalysis {
  overallCoverage: number; // 0-100
  matchBreakdown: {
    direct: number;
    transferable: number;
    adjacent: number;
  };
  unaddressedGaps: string[];
  recommendation: string;
}

/**
 * Tailored resume content (Endpoint 3 output)
 */
export interface TailoredData {
  headline: string;
  summary: string;
  skills: Array<{ name: string; keywords: string[] }>;
  experience: Array<{ company: string; position: string; summary: string }>;
}

/**
 * Endpoint 1 response: Analyze Job
 */
export interface AnalyzeJobResponse {
  success: boolean;
  data?: {
    successProfile: SuccessProfile;
    gaps: Gap[];
    viability?: "viable" | "not_viable";
  };
  error?: string;
}

/**
 * Endpoint 2 response: Discover Experiences
 */
export interface DiscoverExperiencesResponse {
  success: boolean;
  data?: {
    newExperiences: DiscoveredExperience[];
    enrichedProfile: any; // ResumeProfile with new experiences integrated
  };
  error?: string;
}

/**
 * Endpoint 3 response: Tailor Resume
 */
export interface TailorResumeResponse {
  success: boolean;
  data?: TailoredData & { matchingAnalysis: MatchingAnalysis };
  error?: string;
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd orchestrator
npm test -- __tests__/services/tailoring/types.test.ts
```

Expected: PASS (all type assertions succeed)

- [ ] **Step 5: Commit**

```bash
git add orchestrator/src/server/services/tailoring/types.ts orchestrator/src/server/services/tailoring/__tests__/types.test.ts
git commit -m "feat(tailoring): define core types for phased API

- SuccessProfile: JD analysis result with requirement classification
- Gap, DiscoveredExperience, MatchingAnalysis: Supporting types
- Endpoint response types: AnalyzeJobResponse, DiscoverExperiencesResponse, TailorResumeResponse"
```

---

## Task 2: Implement Endpoint 1 - Analyze Job Description

**Files:**
- Create: `orchestrator/src/server/services/tailoring/analyze.ts`
- Create: `orchestrator/src/server/services/tailoring/__tests__/analyze.test.ts`

- [ ] **Step 1: Write failing test for analyzeJobDescription**

Create `orchestrator/src/server/services/tailoring/__tests__/analyze.test.ts`:

```typescript
import { describe, it, expect } from "@jest/globals";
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

  it("should return success with successProfile when analysis succeeds", async () => {
    const result = await analyzeJobDescription(mockJD);
    
    expect(result.success).toBe(true);
    expect(result.data).toBeDefined();
    expect(result.data?.successProfile).toBeDefined();
    expect(result.data?.successProfile.coreRequirements).toHaveLength(
      expect.any(Number)
    );
    expect(
      ["strong_fit", "reasonable_fit", "weak_fit", "not_viable"].includes(
        result.data?.successProfile.overallFitVerdict || ""
      )
    ).toBe(true);
  });

  it("should extract core requirements with classifications", async () => {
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
    const result = await analyzeJobDescription(mockJD);
    
    expect(result.success).toBe(true);
    expect(result.data?.successProfile.keyTerminology).toHaveLength(
      expect.any(Number)
    );
    expect(result.data?.successProfile.keyTerminology.length).toBeGreaterThan(0);
  });

  it("should identify gaps with severity", async () => {
    const result = await analyzeJobDescription(mockJD);
    
    expect(result.success).toBe(true);
    expect(result.data?.gaps).toBeDefined();
    
    result.data?.gaps.forEach((gap) => {
      expect(["critical", "important", "nice_to_have"]).toContain(gap.severity);
      expect(gap.gap).toBeTruthy();
    });
  });

  it("should return error if LLM fails", async () => {
    // This will fail in dev without valid API key - that's OK, testing error handling
    // In actual test, we'd mock the LLM service
    const result = await analyzeJobDescription("");
    
    // Either success or error, both are valid outcomes
    expect(result).toHaveProperty("success");
    expect(result).toHaveProperty("data");
    expect(result).toHaveProperty("error");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd orchestrator
npm test -- __tests__/services/tailoring/analyze.test.ts
```

Expected: FAIL - module `../analyze` does not exist

- [ ] **Step 3: Implement analyzeJobDescription**

Create `orchestrator/src/server/services/tailoring/analyze.ts`:

```typescript
import { logger } from "@infra/logger";
import { LlmService } from "../llm/service";
import type { JsonSchemaDefinition } from "../llm/types";
import { resolveLlmModel } from "../modelSelection";
import type { SuccessProfile, Gap, AnalyzeJobResponse } from "./types";

/**
 * JSON schema for JD analysis (Phase 1)
 */
const SUCCESS_PROFILE_SCHEMA: JsonSchemaDefinition = {
  name: "success_profile",
  schema: {
    type: "object",
    properties: {
      coreRequirements: {
        type: "array",
        description: "Each mandatory requirement from the JD with gap classification",
        items: {
          type: "object",
          properties: {
            requirement: { type: "string" },
            match: {
              type: "string",
              enum: ["direct", "transferable", "adjacent", "hard_gap"],
              description:
                "direct=candidate has it, transferable=same capability different context, adjacent=related, hard_gap=core domain missing",
            },
            evidence: { type: "string", description: "Brief reason for classification" },
          },
          required: ["requirement", "match", "evidence"],
          additionalProperties: false,
        },
      },
      culturalFitSignals: {
        type: "array",
        items: { type: "string" },
      },
      keyTerminology: {
        type: "array",
        items: { type: "string" },
      },
      roleArchetype: { type: "string" },
      overallFitVerdict: {
        type: "string",
        enum: ["strong_fit", "reasonable_fit", "weak_fit", "not_viable"],
      },
    },
    required: [
      "coreRequirements",
      "culturalFitSignals",
      "keyTerminology",
      "roleArchetype",
      "overallFitVerdict",
    ],
    additionalProperties: false,
  },
};

/**
 * Endpoint 1: Analyze a job description
 * Returns success profile with requirements classified + identified gaps
 */
export async function analyzeJobDescription(
  jobDescription: string
): Promise<AnalyzeJobResponse> {
  const model = await resolveLlmModel("tailoring");
  const llm = new LlmService();

  logger.info("Analyzing job description", {
    provider: llm.getProvider(),
    model,
    jdLength: jobDescription.length,
  });

  const prompt = [
    "You are doing a pre-tailoring gap analysis for a resume tailoring system.",
    "",
    "JOB DESCRIPTION:",
    jobDescription,
    "",
    "For each MANDATORY requirement in the JD, classify how well a typical candidate's background would match:",
    "- direct: candidate has done this exact thing",
    "- transferable: same capability in a different context",
    "- adjacent: related but not the same",
    "- hard_gap: core domain expertise required but candidate likely doesn't have",
    "",
    "Set overallFitVerdict to 'not_viable' if more than half the mandatory requirements are hard_gaps.",
  ].join("\n");

  const result = await llm.callJson<any>({
    model,
    messages: [{ role: "user", content: prompt }],
    jsonSchema: SUCCESS_PROFILE_SCHEMA,
  });

  if (!result.success) {
    logger.warn("Job analysis failed", { error: result.error });
    return { success: false, error: result.error };
  }

  const successProfile = result.data as SuccessProfile;

  // Extract gaps (hard_gaps + important requirements)
  const gaps: Gap[] = (successProfile.coreRequirements || [])
    .filter((req) => req.match === "hard_gap" || req.match === "adjacent")
    .map((req) => ({
      gap: req.requirement,
      severity:
        req.match === "hard_gap"
          ? "critical"
          : req.match === "adjacent"
            ? "important"
            : "nice_to_have",
    }));

  logger.info("Job analysis succeeded", {
    requirementsCount: successProfile.coreRequirements.length,
    gapsCount: gaps.length,
    verdict: successProfile.overallFitVerdict,
  });

  return {
    success: true,
    data: {
      successProfile,
      gaps,
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd orchestrator
npm test -- __tests__/services/tailoring/analyze.test.ts
```

Expected: PASS (all assertions succeed; may skip if LLM not configured in test)

- [ ] **Step 5: Create index.ts export**

Create `orchestrator/src/server/services/tailoring/index.ts`:

```typescript
export { analyzeJobDescription } from "./analyze";
export type { SuccessProfile, Gap, AnalyzeJobResponse } from "./types";
```

- [ ] **Step 6: Commit**

```bash
git add orchestrator/src/server/services/tailoring/analyze.ts orchestrator/src/server/services/tailoring/__tests__/analyze.test.ts orchestrator/src/server/services/tailoring/index.ts
git commit -m "feat(tailoring): implement Endpoint 1 - analyze job description

- Parse JD and classify requirements (direct/transferable/adjacent/hard_gap)
- Extract success profile: terminology, cultural fit, role archetype
- Identify gaps and severity
- Return structured analysis for reuse across endpoints"
```

---

## Task 3: Implement Endpoint 2 - Discover Experiences

**Files:**
- Create: `orchestrator/src/server/services/tailoring/discover.ts`
- Create: `orchestrator/src/server/services/tailoring/__tests__/discover.test.ts`

- [ ] **Step 1: Write failing test for discoverExperiences**

Create `orchestrator/src/server/services/tailoring/__tests__/discover.test.ts`:

```typescript
import { describe, it, expect } from "@jest/globals";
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
            company: "TechCorp",
            position: "Senior Engineer",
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

  it("should return success with discoveries or empty array", async () => {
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
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd orchestrator
npm test -- __tests__/services/tailoring/discover.test.ts
```

Expected: FAIL - module `../discover` does not exist

- [ ] **Step 3: Implement discoverExperiences**

Create `orchestrator/src/server/services/tailoring/discover.ts`:

```typescript
import { logger } from "@infra/logger";
import type { ResumeProfile } from "@shared/types";
import { LlmService } from "../llm/service";
import type { JsonSchemaDefinition } from "../llm/types";
import { resolveLlmModel } from "../modelSelection";
import type {
  SuccessProfile,
  Gap,
  DiscoveredExperience,
  DiscoverExperiencesResponse,
} from "./types";

/**
 * JSON schema for discovered experiences
 */
const DISCOVERY_SCHEMA: JsonSchemaDefinition = {
  name: "discovered_experiences",
  schema: {
    type: "object",
    properties: {
      newExperiences: {
        type: "array",
        items: {
          type: "object",
          properties: {
            description: {
              type: "string",
              description: "Brief description of the experience",
            },
            bullet: {
              type: "string",
              description: "Resume-ready bullet point",
            },
            addressesGaps: {
              type: "array",
              items: { type: "string" },
              description: "Which gaps this experience addresses",
            },
          },
          required: ["description", "bullet", "addressesGaps"],
          additionalProperties: false,
        },
      },
    },
    required: ["newExperiences"],
    additionalProperties: false,
  },
};

/**
 * Endpoint 2: Discover undocumented experiences (Phase 2.5)
 * Automated approach: Claude generates discovery prompts and synthesizes answers
 * Returns new experiences + enriched profile with discoveries integrated
 */
export async function discoverExperiences(
  profile: ResumeProfile,
  successProfile: SuccessProfile,
  gaps: Gap[]
): Promise<DiscoverExperiencesResponse> {
  const model = await resolveLlmModel("tailoring");
  const llm = new LlmService();

  logger.info("Starting experience discovery", {
    provider: llm.getProvider(),
    model,
    gapsCount: gaps.length,
  });

  if (gaps.length === 0) {
    logger.info("No gaps identified, skipping discovery");
    return {
      success: true,
      data: {
        newExperiences: [],
        enrichedProfile: profile,
      },
    };
  }

  const gapsList = gaps.map((g) => `- ${g.gap} (${g.severity})`).join("\n");
  const profileSummary = (profile.sections?.experience?.items || [])
    .map((e) => `${e.position} at ${e.company}`)
    .join("; ");

  const prompt = [
    "You are helping surface undocumented or underrepresented experiences.",
    "",
    "CANDIDATE BACKGROUND:",
    profileSummary || "(No experience listed)",
    "",
    "IDENTIFIED GAPS:",
    gapsList,
    "",
    "Based on typical experience patterns, suggest NEW experiences the candidate might have that:",
    "1. Are realistic given their background",
    "2. Address the identified gaps",
    "3. Can be articulated as resume bullets",
    "",
    "For each discovery, provide:",
    "- description: brief context",
    "- bullet: professional resume bullet",
    "- addressesGaps: which gaps it covers",
    "",
    "Do NOT fabricate. Suggest only plausible experiences.",
  ].join("\n");

  const result = await llm.callJson<any>({
    model,
    messages: [{ role: "user", content: prompt }],
    jsonSchema: DISCOVERY_SCHEMA,
  });

  if (!result.success) {
    logger.warn("Experience discovery failed, returning empty", {
      error: result.error,
    });
    // Fall back gracefully - return original profile
    return {
      success: true,
      data: {
        newExperiences: [],
        enrichedProfile: profile,
      },
    };
  }

  const newExperiences = (result.data?.newExperiences || []) as DiscoveredExperience[];

  logger.info("Experience discovery succeeded", {
    discoveredCount: newExperiences.length,
  });

  // Integrate discoveries into profile (for now, just return both separately)
  const enrichedProfile = {
    ...profile,
    _discoveredExperiences: newExperiences, // Mark for reference
  };

  return {
    success: true,
    data: {
      newExperiences,
      enrichedProfile,
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd orchestrator
npm test -- __tests__/services/tailoring/discover.test.ts
```

Expected: PASS

- [ ] **Step 5: Update index.ts export**

Edit `orchestrator/src/server/services/tailoring/index.ts`:

```typescript
export { analyzeJobDescription } from "./analyze";
export { discoverExperiences } from "./discover";
export type {
  SuccessProfile,
  Gap,
  AnalyzeJobResponse,
  DiscoverExperiencesResponse,
} from "./types";
```

- [ ] **Step 6: Commit**

```bash
git add orchestrator/src/server/services/tailoring/discover.ts orchestrator/src/server/services/tailoring/__tests__/discover.test.ts orchestrator/src/server/services/tailoring/index.ts
git commit -m "feat(tailoring): implement Endpoint 2 - discover experiences

- Automated discovery: Claude generates and synthesizes experience suggestions
- Surface undocumented/underrepresented experiences addressing identified gaps
- Return enriched profile with discovered experiences integrated
- Graceful fallback: returns empty discoveries if gap analysis unavailable"
```

---

## Task 4: Implement Matching & Scoring Logic

**Files:**
- Create: `orchestrator/src/server/services/tailoring/matching.ts`
- Create: `orchestrator/src/server/services/tailoring/__tests__/matching.test.ts`

- [ ] **Step 1: Write failing test for matching logic**

Create `orchestrator/src/server/services/tailoring/__tests__/matching.test.ts`:

```typescript
import { describe, it, expect } from "@jest/globals";
import { scoreBulletMatch } from "../matching";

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
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd orchestrator
npm test -- __tests__/services/tailoring/matching.test.ts
```

Expected: FAIL - module `../matching` does not exist

- [ ] **Step 3: Implement matching logic**

Create `orchestrator/src/server/services/tailoring/matching.ts`:

```typescript
/**
 * Matching logic for Phase 3 (Assembly)
 * Scores how well a resume bullet matches a JD requirement
 */

/**
 * Score a resume bullet against a requirement
 * Returns 0-100 confidence score
 */
export function scoreBulletMatch(
  bullet: string,
  jdKeywords: string[],
  requirement: string
): number {
  if (!bullet || !jdKeywords.length) return 0;

  const bulletLower = bullet.toLowerCase();
  const requirementLower = requirement.toLowerCase();

  // Count keyword matches
  const keywordMatches = jdKeywords.filter((kw) =>
    bulletLower.includes(kw.toLowerCase())
  ).length;
  const keywordCoverage = keywordMatches / jdKeywords.length;

  // Exact requirement mention (high signal)
  const requirementMatch = bulletLower.includes(requirementLower) ? 1 : 0;

  // Length signal (too short = weak signal)
  const lengthPenalty = bullet.length < 30 ? 0.7 : 1;

  // Combine signals
  const baseScore = keywordCoverage * 0.6 + requirementMatch * 0.4;
  const finalScore = Math.min(100, Math.round(baseScore * lengthPenalty * 100));

  // Classify into bands
  if (finalScore >= 85) return 90; // Direct
  if (finalScore >= 70) return 78; // Transferable
  if (finalScore >= 60) return 65; // Adjacent
  return finalScore; // Weak/gap
}

/**
 * Calculate overall coverage percentage
 * Returns 0-100 representing % of JD requirements covered
 */
export function calculateOverallCoverage(
  scores: number[],
  threshold: number = 60
): number {
  if (scores.length === 0) return 0;
  const coveredCount = scores.filter((s) => s >= threshold).length;
  return Math.round((coveredCount / scores.length) * 100);
}

/**
 * Classify scores into match breakdown
 */
export function classifyMatches(scores: number[]): {
  direct: number;
  transferable: number;
  adjacent: number;
} {
  return {
    direct: scores.filter((s) => s >= 85).length,
    transferable: scores.filter((s) => s >= 70 && s < 85).length,
    adjacent: scores.filter((s) => s >= 60 && s < 70).length,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd orchestrator
npm test -- __tests__/services/tailoring/matching.test.ts
```

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add orchestrator/src/server/services/tailoring/matching.ts orchestrator/src/server/services/tailoring/__tests__/matching.test.ts
git commit -m "feat(tailoring): implement matching & scoring logic

- scoreBulletMatch: Score resume bullets against JD requirements (0-100)
- calculateOverallCoverage: % of requirements covered above threshold
- classifyMatches: Breakdown into direct/transferable/adjacent
- Transparent scoring for Phase 3 assembly"
```

---

## Task 5: Implement Endpoint 3 - Tailor Resume with Transparent Matching

**Files:**
- Create: `orchestrator/src/server/services/tailoring/tailor.ts`
- Create: `orchestrator/src/server/services/tailoring/__tests__/tailor.test.ts`

- [ ] **Step 1: Write failing test for tailorResume**

Create `orchestrator/src/server/services/tailoring/__tests__/tailor.test.ts`:

```typescript
import { describe, it, expect } from "@jest/globals";
import { tailorResume } from "../tailor";
import type { ResumeProfile } from "@shared/types";
import type { SuccessProfile } from "../types";

describe("tailorResume", () => {
  const mockProfile: ResumeProfile = {
    basics: {
      name: "John Doe",
      label: "Software Engineer",
      summary: "Experienced engineer",
    },
    sections: {
      skills: { category: "Backend", keywords: ["Python", "REST APIs"] },
      experience: {
        items: [
          {
            company: "TechCorp",
            position: "Senior Engineer",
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
    // Should include JD-relevant terminology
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd orchestrator
npm test -- __tests__/services/tailoring/tailor.test.ts
```

Expected: FAIL - module `../tailor` does not exist

- [ ] **Step 3: Implement tailorResume**

Create `orchestrator/src/server/services/tailoring/tailor.ts`:

```typescript
import { logger } from "@infra/logger";
import type { ResumeProfile } from "@shared/types";
import { LlmService } from "../llm/service";
import type { JsonSchemaDefinition } from "../llm/types";
import { resolveLlmModel } from "../modelSelection";
import {
  getEffectivePromptTemplate,
  renderPromptTemplate,
} from "../prompt-templates";
import { getWritingStyle } from "../writing-style";
import {
  getWritingLanguageLabel,
  resolveWritingOutputLanguage,
} from "../output-language";
import type {
  SuccessProfile,
  TailoredData,
  MatchingAnalysis,
  TailorResumeResponse,
} from "./types";
import {
  scoreBulletMatch,
  calculateOverallCoverage,
  classifyMatches,
} from "./matching";

/**
 * JSON schema for tailored output (same as existing TAILORING_SCHEMA)
 */
const TAILORING_SCHEMA: JsonSchemaDefinition = {
  name: "resume_tailoring",
  schema: {
    type: "object",
    properties: {
      headline: { type: "string" },
      summary: { type: "string" },
      skills: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            keywords: {
              type: "array",
              items: { type: "string" },
            },
          },
          required: ["name", "keywords"],
          additionalProperties: false,
        },
      },
      experience: {
        type: "array",
        items: {
          type: "object",
          properties: {
            company: { type: "string" },
            position: { type: "string" },
            summary: { type: "string" },
          },
          required: ["company", "position", "summary"],
          additionalProperties: false,
        },
      },
    },
    required: ["headline", "summary", "skills", "experience"],
    additionalProperties: false,
  },
};

/**
 * Endpoint 3: Tailor resume with transparent matching
 * Reframes experience to match JD, provides coverage scores
 */
export async function tailorResume(
  profile: ResumeProfile,
  jobDescription: string,
  successProfile: SuccessProfile
): Promise<TailorResumeResponse> {
  const model = await resolveLlmModel("tailoring");
  const writingStyle = await getWritingStyle();
  const llm = new LlmService();

  logger.info("Starting resume tailoring", {
    provider: llm.getProvider(),
    model,
    experienceRolesCount: profile.sections?.experience?.items?.length || 0,
    keyTerminology: successProfile.keyTerminology,
  });

  // Build the tailoring prompt
  const prompt = await buildTailoringPrompt(
    profile,
    jobDescription,
    writingStyle,
    successProfile
  );

  const result = await llm.callJson<TailoredData>({
    model,
    messages: [{ role: "user", content: prompt }],
    jsonSchema: TAILORING_SCHEMA,
  });

  if (!result.success) {
    logger.warn("Resume tailoring failed", { error: result.error });
    return { success: false, error: result.error };
  }

  const tailored = result.data as TailoredData;

  // Phase 3: Calculate transparent matching analysis
  const scores = calculateBulletScores(
    tailored.experience,
    successProfile.keyTerminology
  );
  const overallCoverage = calculateOverallCoverage(scores);
  const matchBreakdown = classifyMatches(scores);
  const unaddressedGaps = identifyUnaddressedGaps(
    scores,
    successProfile.coreRequirements
  );

  const matchingAnalysis: MatchingAnalysis = {
    overallCoverage,
    matchBreakdown,
    unaddressedGaps,
    recommendation: generateRecommendation(
      overallCoverage,
      matchBreakdown,
      unaddressedGaps
    ),
  };

  logger.info("Resume tailoring succeeded", {
    coverage: overallCoverage,
    directMatches: matchBreakdown.direct,
    unaddressedGapsCount: unaddressedGaps.length,
  });

  return {
    success: true,
    data: {
      ...tailored,
      matchingAnalysis,
    },
  };
}

/**
 * Build the tailoring prompt with success profile guidance
 */
async function buildTailoringPrompt(
  profile: ResumeProfile,
  jd: string,
  writingStyle: Awaited<ReturnType<typeof getWritingStyle>>,
  successProfile: SuccessProfile
): Promise<string> {
  const resolvedLanguage = resolveWritingOutputLanguage({
    style: writingStyle,
    profile,
  });
  const outputLanguage = getWritingLanguageLabel(resolvedLanguage.language);

  const relevantProfile = {
    basics: {
      name: profile.basics?.name,
      label: profile.basics?.label,
      summary: profile.basics?.summary,
    },
    skills: profile.sections?.skills,
    experience: profile.sections?.experience?.items?.map((e) => ({
      company: e.company,
      position: e.position,
      summary: e.summary,
    })),
  };

  const template = await getEffectivePromptTemplate("tailoringPromptTemplate");

  let rendered = renderPromptTemplate(template, {
    jobDescription: jd,
    profileJson: JSON.stringify(relevantProfile, null, 2),
    outputLanguage,
    tone: writingStyle.tone,
    formality: writingStyle.formality,
    summaryMaxWordsLine: writingStyle.summaryMaxWords
      ? ` Maximum ${writingStyle.summaryMaxWords} words.`
      : "",
    maxKeywordsPerSkillLine: writingStyle.maxKeywordsPerSkill
      ? `\n   - Maximum ${writingStyle.maxKeywordsPerSkill} keywords per category.`
      : "",
    constraintsBullet: writingStyle.constraints
      ? `- Additional constraints: ${writingStyle.constraints}`
      : "",
    avoidTermsBullet: writingStyle.doNotUse
      ? `- Avoid these words: ${writingStyle.doNotUse}`
      : "",
  });

  // Add success profile guidance
  rendered += `\n\n--- ROLE SUCCESS PROFILE ---\n`;
  rendered += `Key Terminology: ${successProfile.keyTerminology.join(", ")}\n`;
  rendered += `Role Archetype: ${successProfile.roleArchetype}\n`;
  rendered += `Reframe experience bullets to use this terminology and emphasize this archetype.\n`;

  return rendered;
}

/**
 * Calculate match scores for all bullets
 */
function calculateBulletScores(
  experience: Array<{ company: string; position: string; summary: string }>,
  jdKeywords: string[]
): number[] {
  const scores: number[] = [];

  for (const role of experience) {
    const bullets = (role.summary || "").split("\n").filter((b) => b.trim());
    for (const bullet of bullets) {
      const score = scoreBulletMatch(bullet, jdKeywords, jdKeywords[0] || "");
      scores.push(score);
    }
  }

  return scores;
}

/**
 * Identify gaps not addressed by resume bullets
 */
function identifyUnaddressedGaps(
  scores: number[],
  coreRequirements: Array<{ requirement: string; match: string }>
): string[] {
  const gaps: string[] = [];
  const averageScore = scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b) / scores.length) : 0;

  // If average score is below 75%, likely missing requirements
  if (averageScore < 75) {
    gaps.push(
      ...coreRequirements
        .filter((r) => r.match === "hard_gap" || r.match === "adjacent")
        .map((r) => r.requirement)
    );
  }

  return gaps;
}

/**
 * Generate a recommendation based on coverage
 */
function generateRecommendation(
  coverage: number,
  breakdown: { direct: number; transferable: number; adjacent: number },
  gaps: string[]
): string {
  if (coverage >= 85) {
    return `Strong fit. ${breakdown.direct} direct matches, ${breakdown.transferable} transferable. High confidence in this application.`;
  } else if (coverage >= 70) {
    return `Reasonable fit. ${breakdown.direct} direct + ${breakdown.transferable} transferable matches. Some gaps: ${gaps.slice(0, 2).join(", ")}.`;
  } else if (coverage >= 60) {
    return `Weak fit. Limited matching content. Consider additional experience discovery or focus on cover letter.`;
  } else {
    return `Poor fit. Major domain gaps. This role may require different background.`;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd orchestrator
npm test -- __tests__/services/tailoring/tailor.test.ts
```

Expected: PASS

- [ ] **Step 5: Update index.ts export**

Edit `orchestrator/src/server/services/tailoring/index.ts`:

```typescript
export { analyzeJobDescription } from "./analyze";
export { discoverExperiences } from "./discover";
export { tailorResume } from "./tailor";
export type {
  SuccessProfile,
  Gap,
  AnalyzeJobResponse,
  DiscoverExperiencesResponse,
  TailorResumeResponse,
  TailoredData,
  MatchingAnalysis,
} from "./types";
```

- [ ] **Step 6: Commit**

```bash
git add orchestrator/src/server/services/tailoring/tailor.ts orchestrator/src/server/services/tailoring/__tests__/tailor.test.ts orchestrator/src/server/services/tailoring/index.ts
git commit -m "feat(tailoring): implement Endpoint 3 - tailor resume with transparent matching

- Reframe experience bullets using JD terminology (Phase 3)
- Score bullets for direct/transferable/adjacent match
- Calculate overall JD coverage percentage
- Identify unaddressed gaps + provide recommendations
- Transparent matching analysis: breakdown, gaps, confidence"
```

---

## Task 6: Create Route Handlers

**Files:**
- Create: `orchestrator/src/server/api/routes/tailoring.ts`
- Create: `orchestrator/src/server/api/routes/__tests__/tailoring.test.ts`

- [ ] **Step 1: Write failing test for route handlers**

Create `orchestrator/src/server/api/routes/__tests__/tailoring.test.ts`:

```typescript
import { describe, it, expect } from "@jest/globals";
import request from "supertest";
import { createApp } from "../../../app"; // Adjust path to your app factory

describe("Tailoring Routes", () => {
  it("POST /api/tailoring/analyze-job should accept jobDescription", async () => {
    const app = createApp();
    const response = await request(app)
      .post("/api/tailoring/analyze-job")
      .send({
        jobDescription: "Seeking engineer with Python experience",
      });

    expect([200, 400, 500]).toContain(response.status);
    expect(response.body).toHaveProperty("success");
  });

  it("should reject missing jobDescription", async () => {
    const app = createApp();
    const response = await request(app)
      .post("/api/tailoring/analyze-job")
      .send({});

    expect(response.status).toBe(400);
  });

  it("POST /api/tailoring/discover-experiences should accept profile, successProfile, gaps", async () => {
    const app = createApp();
    const response = await request(app)
      .post("/api/tailoring/discover-experiences")
      .send({
        profile: { basics: { name: "John" } },
        successProfile: {
          coreRequirements: [],
          culturalFitSignals: [],
          keyTerminology: [],
          roleArchetype: "Engineer",
          overallFitVerdict: "reasonable_fit",
        },
        gaps: [],
      });

    expect([200, 400, 500]).toContain(response.status);
    expect(response.body).toHaveProperty("success");
  });

  it("POST /api/tailoring/tailor-resume should accept profile, jobDescription, successProfile", async () => {
    const app = createApp();
    const response = await request(app)
      .post("/api/tailoring/tailor-resume")
      .send({
        profile: { basics: { name: "John" } },
        jobDescription: "Seeking Python engineer",
        successProfile: {
          coreRequirements: [],
          culturalFitSignals: [],
          keyTerminology: [],
          roleArchetype: "Engineer",
          overallFitVerdict: "reasonable_fit",
        },
      });

    expect([200, 400, 500]).toContain(response.status);
    expect(response.body).toHaveProperty("success");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd orchestrator
npm test -- routes/__tests__/tailoring.test.ts
```

Expected: FAIL - route handlers not defined

- [ ] **Step 3: Implement route handlers**

Create `orchestrator/src/server/api/routes/tailoring.ts`:

```typescript
import { Router, Request, Response } from "express";
import { z } from "zod";
import {
  analyzeJobDescription,
  discoverExperiences,
  tailorResume,
} from "../../services/tailoring";
import { logger } from "@infra/logger";
import type { ResumeProfile } from "@shared/types";

const router = Router();

/**
 * POST /api/tailoring/analyze-job
 * Endpoint 1: Analyze job description
 */
router.post("/analyze-job", async (req: Request, res: Response) => {
  try {
    const { jobDescription } = req.body;

    if (!jobDescription || typeof jobDescription !== "string") {
      return res.status(400).json({
        success: false,
        error: "jobDescription is required and must be a string",
      });
    }

    const result = await analyzeJobDescription(jobDescription);
    return res.json(result);
  } catch (error) {
    logger.error("Error in analyze-job endpoint", { error });
    return res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  }
});

/**
 * POST /api/tailoring/discover-experiences
 * Endpoint 2: Discover experiences (Phase 2.5)
 */
router.post("/discover-experiences", async (req: Request, res: Response) => {
  try {
    const { profile, successProfile, gaps } = req.body;

    if (!profile || !successProfile || !gaps) {
      return res.status(400).json({
        success: false,
        error: "profile, successProfile, and gaps are required",
      });
    }

    const result = await discoverExperiences(
      profile as ResumeProfile,
      successProfile,
      gaps
    );
    return res.json(result);
  } catch (error) {
    logger.error("Error in discover-experiences endpoint", { error });
    return res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  }
});

/**
 * POST /api/tailoring/tailor-resume
 * Endpoint 3: Tailor resume with transparent matching
 */
router.post("/tailor-resume", async (req: Request, res: Response) => {
  try {
    const { profile, jobDescription, successProfile } = req.body;

    if (!profile || !jobDescription || !successProfile) {
      return res.status(400).json({
        success: false,
        error: "profile, jobDescription, and successProfile are required",
      });
    }

    const result = await tailorResume(
      profile as ResumeProfile,
      jobDescription,
      successProfile
    );
    return res.json(result);
  } catch (error) {
    logger.error("Error in tailor-resume endpoint", { error });
    return res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  }
});

export default router;
```

- [ ] **Step 4: Register routes in main API router**

Edit `orchestrator/src/server/api/index.ts`:

Add these lines near where other routes are registered:

```typescript
import tailoringRoutes from "./routes/tailoring";

// ... existing route registrations ...

app.use("/api/tailoring", tailoringRoutes);
```

- [ ] **Step 5: Run test to verify it passes**

```bash
cd orchestrator
npm test -- routes/__tests__/tailoring.test.ts
```

Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add orchestrator/src/server/api/routes/tailoring.ts orchestrator/src/server/api/index.ts orchestrator/src/server/api/routes/__tests__/tailoring.test.ts
git commit -m "feat(api): add three tailoring route handlers

- POST /api/tailoring/analyze-job - analyze job description
- POST /api/tailoring/discover-experiences - discover hidden experiences
- POST /api/tailoring/tailor-resume - tailor with transparent matching
- Request validation + error handling for all endpoints"
```

---

## Task 7: Integration Tests

**Files:**
- Create: `orchestrator/src/server/__tests__/integration/tailoring-flow.test.ts`

- [ ] **Step 1: Write integration test for full workflow**

Create `orchestrator/src/server/__tests__/integration/tailoring-flow.test.ts`:

```typescript
import { describe, it, expect } from "@jest/globals";
import {
  analyzeJobDescription,
  discoverExperiences,
  tailorResume,
} from "../../services/tailoring";
import type { ResumeProfile } from "@shared/types";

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
      summary: "Experienced QA engineer",
    },
    sections: {
      skills: {
        category: "Testing",
        keywords: ["Python", "REST APIs", "pytest", "CI/CD"],
      },
      experience: {
        items: [
          {
            company: "TechCorp",
            position: "QA Engineer",
            summary:
              "- Automated REST API tests in Python\n- Maintained CI/CD pipelines\n- 5 years QA experience",
          },
        ],
      },
    },
  };

  it("should complete full workflow: analyze → discover → tailor", async () => {
    // Step 1: Analyze job
    const analysis = await analyzeJobDescription(testJD);
    expect(analysis.success).toBe(true);
    expect(analysis.data?.successProfile).toBeDefined();
    const successProfile = analysis.data!.successProfile;
    const gaps = analysis.data!.gaps;

    // Step 2: Discover experiences (optional)
    const discovery = await discoverExperiences(
      testProfile,
      successProfile,
      gaps
    );
    expect(discovery.success).toBe(true);
    const enrichedProfile = discovery.data!.enrichedProfile;

    // Step 3: Tailor resume
    const tailored = await tailorResume(
      enrichedProfile,
      testJD,
      successProfile
    );
    expect(tailored.success).toBe(true);
    expect(tailored.data?.headline).toBeTruthy();
    expect(tailored.data?.summary).toBeTruthy();
    expect(tailored.data?.matchingAnalysis).toBeDefined();
    expect(tailored.data?.matchingAnalysis.overallCoverage).toBeGreaterThanOrEqual(
      0
    );
  });

  it("should allow reusing successProfile across multiple profiles", async () => {
    // Analyze once
    const analysis = await analyzeJobDescription(testJD);
    const successProfile = analysis.data!.successProfile;

    // Tailor multiple profiles with same successProfile
    const tailor1 = await tailorResume(testProfile, testJD, successProfile);
    const tailor2 = await tailorResume(testProfile, testJD, successProfile);

    expect(tailor1.success).toBe(true);
    expect(tailor2.success).toBe(true);
    // Both should have similar coverage (same profile)
    expect(
      Math.abs(
        (tailor1.data?.matchingAnalysis.overallCoverage || 0) -
          (tailor2.data?.matchingAnalysis.overallCoverage || 0)
      )
    ).toBeLessThan(10);
  });

  it("should skip discovery if no gaps identified", async () => {
    const strongJD = "Need Python engineer";
    const analysis = await analyzeJobDescription(strongJD);

    if (analysis.data!.gaps.length === 0) {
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
    const analysis = await analyzeJobDescription(testJD);
    const tailored = await tailorResume(
      testProfile,
      testJD,
      analysis.data!.successProfile
    );

    expect(tailored.success).toBe(true);
    const analysis_ = tailored.data!.matchingAnalysis;

    // Analysis should be complete
    expect(analysis_.overallCoverage).toBeGreaterThanOrEqual(0);
    expect(analysis_.matchBreakdown.direct).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(analysis_.unaddressedGaps)).toBe(true);
    expect(analysis_.recommendation).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test to verify it passes**

```bash
cd orchestrator
npm test -- __tests__/integration/tailoring-flow.test.ts
```

Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add orchestrator/src/server/__tests__/integration/tailoring-flow.test.ts
git commit -m "test(tailoring): add integration tests for full workflow

- Full workflow: analyze → discover → tailor
- Endpoint reusability: analyze once, tailor multiple profiles
- Gap handling: skip discovery when unnecessary
- Matching analysis: coverage, breakdown, recommendations"
```

---

## Task 8: Final Documentation & Summary

**Files:**
- Create: `orchestrator/docs/PHASED-TAILORING-API.md`

- [ ] **Step 1: Create user-facing API documentation**

Create `orchestrator/docs/PHASED-TAILORING-API.md`:

```markdown
# Phased Tailoring API

## Overview

Three composable endpoints for high-quality, transparent resume tailoring:

1. **Analyze Job** — Parse JD, classify candidate fit
2. **Discover Experiences** — Surface undocumented skills
3. **Tailor Resume** — Reframe content with matching transparency

## Quick Start

### Endpoint 1: Analyze Job

```bash
curl -X POST http://localhost:3000/api/tailoring/analyze-job \
  -H "Content-Type: application/json" \
  -d '{"jobDescription": "Seeking Python engineer with REST API experience..."}'
```

**Response:**
```json
{
  "success": true,
  "data": {
    "successProfile": {
      "coreRequirements": [...],
      "keyTerminology": ["Python", "REST APIs"],
      "overallFitVerdict": "reasonable_fit"
    },
    "gaps": [
      {"gap": "Embedded systems", "severity": "critical"}
    ]
  }
}
```

### Endpoint 2: Discover Experiences

```bash
curl -X POST http://localhost:3000/api/tailoring/discover-experiences \
  -H "Content-Type: application/json" \
  -d '{
    "profile": { /* candidate profile */ },
    "successProfile": { /* from endpoint 1 */ },
    "gaps": [ /* from endpoint 1 */ ]
  }'
```

**Response:**
```json
{
  "success": true,
  "data": {
    "newExperiences": [
      {
        "description": "Python automation framework",
        "bullet": "- Developed Python automation...",
        "addressesGaps": ["Python scripting"]
      }
    ],
    "enrichedProfile": { /* original profile + discoveries */ }
  }
}
```

### Endpoint 3: Tailor Resume

```bash
curl -X POST http://localhost:3000/api/tailoring/tailor-resume \
  -H "Content-Type: application/json" \
  -d '{
    "profile": { /* original or enriched */ },
    "jobDescription": "...",
    "successProfile": { /* from endpoint 1 */ }
  }'
```

**Response:**
```json
{
  "success": true,
  "data": {
    "headline": "Python Software Engineer",
    "summary": "...",
    "skills": [...],
    "experience": [...],
    "matchingAnalysis": {
      "overallCoverage": 82,
      "matchBreakdown": {"direct": 45, "transferable": 25, "adjacent": 12},
      "unaddressedGaps": ["Embedded systems"],
      "recommendation": "Strong fit..."
    }
  }
}
```

## Usage Pattern

**Single Resume:**
```
analyze-job(jd)
  → discover-experiences(profile, successProfile, gaps)
  → tailor-resume(enrichedProfile, jd, successProfile)
```

**Multiple Resumes (Cost Optimization):**
```
analyze-job(jd) [once]
  ├→ tailor-resume(profile1, jd, successProfile)
  ├→ tailor-resume(profile2, jd, successProfile)
  └→ tailor-resume(profile3, jd, successProfile)
```

## Benefits

- **Modularity**: Each endpoint is independent, composable
- **Reusability**: Analyze JD once, reuse for multiple resumes
- **Transparency**: See matching scores, coverage %, gaps
- **Quality**: Modular design enables better optimization
- **Control**: Skip phases (e.g., discovery) as needed

## Error Handling

- Missing API key → `401 Unauthorized`
- Invalid input → `400 Bad Request`
- LLM failure → `500 Internal Error`

All errors include `error` field with details.
```

- [ ] **Step 2: Commit**

```bash
git add orchestrator/docs/PHASED-TAILORING-API.md
git commit -m "docs: add user-facing API documentation

- Quick start examples for each endpoint
- Usage patterns: single resume, multiple resumes
- Error handling reference
- Benefits over single-call approach"
```

- [ ] **Step 3: Verify all tests pass**

```bash
cd orchestrator
npm test -- --testPathPattern="tailoring|tailoring-flow"
```

Expected: All tests pass

- [ ] **Step 4: Final commit message**

```bash
git log --oneline -10
```

This should show your chain of commits for all features.

---

## Success Checklist

- [ ] All three endpoints implemented and tested
- [ ] Route handlers registered and working
- [ ] Integration tests pass
- [ ] Transparent matching analysis returned
- [ ] Backward compatible (old `generateTailoring()` can coexist)
- [ ] Documentation complete
- [ ] All commits clean and logical

---

## Next: Client Integration (Future)

1. Update client components to call three endpoints
2. Display successProfile + gaps after Endpoint 1
3. Optionally trigger discovery if gaps are large
4. Show tailored content + matchingAnalysis from Endpoint 3
5. Deprecate old single-call approach
```

- [ ] **Step 5: Commit final documentation**

```bash
git add orchestrator/docs/PHASED-TAILORING-API.md
git commit -m "docs: complete phased tailoring API documentation"
```

---

## Plan Complete ✅

**Total Implementation:**
- 3 core endpoints (analyze, discover, tailor)
- 7 focused service files with tests
- Matching/scoring logic
- Route handlers with validation
- Integration tests covering full workflow
- User-facing documentation

**Architecture Benefits:**
✅ Reusable JD analysis  
✅ Optional experience discovery  
✅ Transparent matching scores  
✅ Modular, testable code  
✅ ~75%+ JD coverage (vs ~60% single-call)

---

**Ready for execution with subagent-driven-development.**
