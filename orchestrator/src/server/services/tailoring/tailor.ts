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
 * JSON schema for tailored output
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

  rendered += `\n\n--- ROLE SUCCESS PROFILE ---\n`;
  rendered += `Key Terminology: ${successProfile.keyTerminology.join(", ")}\n`;
  rendered += `Role Archetype: ${successProfile.roleArchetype}\n`;
  rendered += `Reframe experience bullets to use this terminology and emphasize this archetype.\n`;

  return rendered;
}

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

function identifyUnaddressedGaps(
  scores: number[],
  coreRequirements: Array<{ requirement: string; match: string }>
): string[] {
  const gaps: string[] = [];
  const averageScore =
    scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b) / scores.length) : 0;

  if (averageScore < 75) {
    gaps.push(
      ...coreRequirements
        .filter((r) => r.match === "hard_gap" || r.match === "adjacent")
        .map((r) => r.requirement)
    );
  }

  return gaps;
}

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
