/**
 * Service for generating tailored resume content (Summary, Headline, Skills).
 */

import { logger } from "@infra/logger";
import type { ResumeProfile } from "@shared/types";
import { LlmService } from "./llm/service";
import type { JsonSchemaDefinition } from "./llm/types";
import { resolveLlmModel } from "./modelSelection";
import {
  getWritingLanguageLabel,
  resolveWritingOutputLanguage,
} from "./output-language";
import {
  getEffectivePromptTemplate,
  renderPromptTemplate,
} from "./prompt-templates";
import {
  getWritingStyle,
  stripKeywordLimitFromConstraints,
  stripLanguageDirectivesFromConstraints,
  stripWordLimitFromConstraints,
} from "./writing-style";

export interface TailoredData {
  summary: string;
  headline: string;
  skills: Array<{ name: string; keywords: string[] }>;
  experience?: Array<{ company: string; position: string; summary: string }>;
  projects?: Array<{ name: string; description: string; summary: string }>;
  education?: Array<{ institution: string; area: string; studyType: string; date: string; summary: string }>;
  certifications?: Array<{ name: string; issuer: string; date: string; summary: string }>;
}

export interface TailoringResult {
  success: boolean;
  data?: TailoredData;
  error?: string;
}

/** JSON schema for resume tailoring response */
const TAILORING_SCHEMA: JsonSchemaDefinition = {
  name: "resume_tailoring",
  schema: {
    type: "object",
    properties: {
      headline: {
        type: "string",
        description: "Job title headline matching the JD exactly",
      },
      summary: {
        type: "string",
        description: "Tailored resume summary paragraph",
      },
      skills: {
        type: "array",
        description: "Skills sections with keywords tailored to the job",
        items: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description: "Skill category name (e.g., Frontend, Backend)",
            },
            keywords: {
              type: "array",
              items: { type: "string" },
              description: "List of skills/technologies in this category",
            },
          },
          required: ["name", "keywords"],
          additionalProperties: false,
        },
      },
      experience: {
        type: "array",
        description: "Tailored experience sections matching the JD",
        items: {
          type: "object",
          properties: {
            company: { type: "string" },
            position: { type: "string" },
            summary: {
              type: "string",
              description: "Reframed experience bullets (in markdown format) that match JD terminology while remaining factual"
            }
          },
          required: ["company", "position", "summary"],
          additionalProperties: false
        }
      },
      projects: {
        type: "array",
        description: "Projects from the profile, optionally reframed to highlight JD relevance",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            description: { type: "string" },
            summary: {
              type: "string",
              description: "1-2 sentences explaining relevance to the job"
            }
          },
          required: ["name", "description", "summary"],
          additionalProperties: false
        }
      },
      education: {
        type: "array",
        description: "Education entries from the profile",
        items: {
          type: "object",
          properties: {
            institution: { type: "string" },
            area: { type: "string" },
            studyType: { type: "string" },
            date: { type: "string" },
            summary: { type: "string" }
          },
          required: ["institution", "area", "studyType", "date", "summary"],
          additionalProperties: false
        }
      },
      certifications: {
        type: "array",
        description: "Certifications from the profile",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            issuer: { type: "string" },
            date: { type: "string" },
            summary: { type: "string" }
          },
          required: ["name", "issuer", "date", "summary"],
          additionalProperties: false
        }
      }
    },
    required: ["headline", "summary", "skills", "experience"],
    additionalProperties: false,
  },
};

/** JSON schema for JD analysis + gap classification (SKILL.md Phase 1) */
const SUCCESS_PROFILE_SCHEMA: JsonSchemaDefinition = {
  name: "success_profile",
  schema: {
    type: "object",
    properties: {
      coreRequirements: {
        type: "array",
        description: "Each mandatory requirement from the JD with a gap classification",
        items: {
          type: "object",
          properties: {
            requirement: { type: "string" },
            match: {
              type: "string",
              enum: ["direct", "transferable", "adjacent", "hard_gap"],
              description: "direct=candidate has it, transferable=same capability different context, adjacent=related, hard_gap=core domain missing entirely"
            },
            evidence: { type: "string", description: "Brief reason for the classification" }
          },
          required: ["requirement", "match", "evidence"],
          additionalProperties: false,
        }
      },
      culturalFitSignals: { type: "array", items: { type: "string" } },
      keyTerminology: { type: "array", items: { type: "string" } },
      roleArchetype: { type: "string" },
      overallFitVerdict: {
        type: "string",
        enum: ["strong_fit", "reasonable_fit", "weak_fit", "not_viable"],
        description: "not_viable means core domain expertise is missing and tailoring would be misleading"
      }
    },
    required: ["coreRequirements", "culturalFitSignals", "keyTerminology", "overallFitVerdict"],
    additionalProperties: false,
  },
};

/**
 * Generate tailored resume content (summary, headline, skills) for a job.
 */
export async function generateTailoring(
  jobDescription: string,
  profile: ResumeProfile,
): Promise<TailoringResult> {
  const [model, writingStyle] = await Promise.all([
    resolveLlmModel("tailoring"),
    getWritingStyle(),
  ]);

  const llm = new LlmService();

  // Log what profile we're working with
  const experienceItems = profile.sections?.experience?.items ?? [];
  logger.info("Starting tailoring", {
    provider: llm.getProvider(),
    model,
    experienceRolesCount: experienceItems.length,
    experienceRoles: experienceItems.map((e) => ({
      company: e.company,
      position: e.position,
      bulletCount: (e.summary ?? "").split("\n").filter((l) => l.trim().startsWith("-")).length,
    })),
  });

  // Stage 1: Analyze JD + classify each requirement against the candidate profile (SKILL.md Phase 1)
  const profileSummary = experienceItems.map((e) =>
    `${e.position} at ${e.company}: ${(e.summary ?? "").split("\n").slice(0, 2).join(" | ")}`
  ).join("\n");

  const researchPrompt = [
    "You are doing a pre-tailoring gap analysis for a resume tailoring system.",
    "",
    "CANDIDATE BACKGROUND SUMMARY:",
    profileSummary,
    "",
    "JOB DESCRIPTION:",
    jobDescription,
    "",
    "For each MANDATORY requirement in the JD, classify how well the candidate's background matches:",
    "- direct: candidate has done this exact thing",
    "- transferable: same capability in a different context (e.g. web API testing vs embedded API testing)",
    "- adjacent: related but not the same (e.g. CI/CD pipelines vs test automation)",
    "- hard_gap: core domain expertise the candidate does not have at all (e.g. embedded firmware, IoT hardware, BLE/LoRa when background is purely web/cloud)",
    "",
    "Set overallFitVerdict to 'not_viable' if more than half the mandatory requirements are hard_gaps.",
    "A hard_gap means no resume reframing can bridge it — it requires actual different experience.",
  ].join("\n");

  logger.info("LLM Call 1 — JD analysis", {
    promptLength: researchPrompt.length,
  });

  const researchResult = await llm.callJson<any>({
    model,
    messages: [{ role: "user", content: researchPrompt }],
    jsonSchema: SUCCESS_PROFILE_SCHEMA,
  });

  if (!researchResult.success) {
    logger.warn("LLM Call 1 (JD analysis) failed — proceeding without success profile", {
      error: researchResult.error,
    });
  } else {
    const reqs = researchResult.data?.coreRequirements ?? [];
    const hardGaps = reqs.filter((r: any) => r.match === "hard_gap");
    const verdict = researchResult.data?.overallFitVerdict;

    logger.info("LLM Call 1 (JD analysis) succeeded", {
      coreRequirementsCount: reqs.length,
      hardGapsCount: hardGaps.length,
      overallFitVerdict: verdict,
      keyTerminologyCount: researchResult.data?.keyTerminology?.length ?? 0,
    });

    // SKILL.md: If core domain is missing, refuse to tailor — it would be misleading
    const hardGapRatio = reqs.length > 0 ? hardGaps.length / reqs.length : 0;
    const isNotViable = verdict === "not_viable" || hardGapRatio > 0.5;

    if (isNotViable) {
      logger.warn("Tailoring aborted — too many hard gaps on mandatory requirements (SKILL.md gap analysis)", {
        hardGapsCount: hardGaps.length,
        totalRequirements: reqs.length,
        hardGapRatio: Math.round(hardGapRatio * 100),
        verdict,
        hardGaps: hardGaps.map((g: any) => g.requirement),
      });

      // Return the gap analysis as structured feedback instead of a fake tailored resume
      const gapRows = reqs.map((r: any) => {
        const icon = r.match === "direct" ? "✅" : r.match === "transferable" ? "⚠️" : r.match === "adjacent" ? "⚠️" : "❌";
        return `${icon} ${r.requirement} — ${r.match.replace("_", " ").toUpperCase()}${r.evidence ? " (" + r.evidence + ")" : ""}`;
      }).join("\n");

      const hardGapList = hardGaps.map((g: any) => `❌ ${g.requirement}`).join("\n");
      const errorMsg = [
        `This role has ${hardGaps.length} hard gap${hardGaps.length > 1 ? "s" : ""} on mandatory requirements (${Math.round(hardGapRatio * 100)}% of all requirements). Generating a tailored resume would be misleading.`,
        "",
        "GAP ANALYSIS:",
        gapRows,
        "",
        "HARD GAPS (core domain expertise missing):",
        hardGapList,
        "",
        "Recommendation: This role requires a fundamentally different background. A tailored resume cannot bridge domain-level gaps.",
      ].join("\n");

      return { success: false, error: errorMsg };
    }
  }

  const successProfileJson = researchResult.success
    ? JSON.stringify(researchResult.data, null, 2)
    : "";

  const prompt = await buildTailoringPrompt(
    profile,
    jobDescription,
    writingStyle,
    successProfileJson,
  );

  logger.info("LLM Call 2 — resume tailoring", {
    promptLength: prompt.length,
    profileExperienceRoles: experienceItems.length,
    firstBulletSample: experienceItems[0]?.summary?.split("\n")?.[0]?.slice(0, 80) ?? "(no bullets)",
  });

  const result = await llm.callJson<TailoredData>({
    model,
    messages: [{ role: "user", content: prompt }],
    jsonSchema: TAILORING_SCHEMA,
  });

  if (!result.success) {
    const context = `provider=${llm.getProvider()} baseUrl=${llm.getBaseUrl()}`;
    logger.warn("LLM Call 2 (tailoring) failed", { error: result.error, context });
    if (result.error.toLowerCase().includes("api key")) {
      const message = `LLM API key not set, cannot generate tailoring. (${context})`;
      return { success: false, error: message };
    }
    return {
      success: false,
      error: `${result.error} (${context})`,
    };
  }

  const { summary, headline, skills, experience, projects, education, certifications } = result.data;

  logger.info("LLM Call 2 (tailoring) succeeded", {
    hasHeadline: !!headline,
    hasSummary: !!summary,
    skillCategories: skills?.length ?? 0,
    experienceRolesReturned: experience?.length ?? 0,
    projectsReturned: projects?.length ?? 0,
    educationEntriesReturned: education?.length ?? 0,
    certificationsReturned: certifications?.length ?? 0,
    experienceRoles: experience?.map((e) => ({
      company: e.company,
      position: e.position,
      bulletCount: (e.summary ?? "").split("\n").filter((l) => l.trim().startsWith("-")).length,
    })) ?? [],
  });

  if (!summary || !headline || !Array.isArray(skills)) {
    logger.warn("AI response missing required tailoring fields", {
      hasHeadline: !!headline,
      hasSummary: !!summary,
      hasSkills: Array.isArray(skills),
    });
  }

  return {
    success: true,
    data: {
      summary: sanitizeText(summary || ""),
      headline: sanitizeText(headline || ""),
      skills: skills || [],
      experience: experience || [],
      projects: projects || [],
      education: education || [],
      certifications: certifications || [],
    },
  };
}

/**
 * Backwards compatibility wrapper if needed, or alias.
 */
export async function generateSummary(
  jobDescription: string,
  profile: ResumeProfile,
): Promise<{ success: boolean; summary?: string; error?: string }> {
  // If we just need summary, we can discard the rest (or cache it? but here we just return summary)
  const result = await generateTailoring(jobDescription, profile);
  return {
    success: result.success,
    summary: result.data?.summary,
    error: result.error,
  };
}

async function buildTailoringPrompt(
  profile: ResumeProfile,
  jd: string,
  writingStyle: Awaited<ReturnType<typeof getWritingStyle>>,
  successProfileJson?: string,
): Promise<string> {
  const resolvedLanguage = resolveWritingOutputLanguage({
    style: writingStyle,
    profile,
  });
  const outputLanguage = getWritingLanguageLabel(resolvedLanguage.language);
  let effectiveConstraints = stripLanguageDirectivesFromConstraints(
    writingStyle.constraints,
  );
  if (writingStyle.summaryMaxWords != null) {
    effectiveConstraints = stripWordLimitFromConstraints(effectiveConstraints);
  }
  if (writingStyle.maxKeywordsPerSkill != null) {
    effectiveConstraints =
      stripKeywordLimitFromConstraints(effectiveConstraints);
  }

  // Extract only needed parts of profile to save tokens
  const relevantProfile = {
    basics: {
      name: profile.basics?.name,
      label: profile.basics?.label, // Original headline
      summary: profile.basics?.summary,
    },
    skills: profile.sections?.skills,
    projects: profile.sections?.projects?.items?.map((p) => ({
      name: p.name,
      description: p.description,
      keywords: p.keywords,
    })),
    experience: profile.sections?.experience?.items?.map((e) => ({
      company: e.company,
      position: e.position,
      summary: e.summary,
    })),
    education: (profile.sections?.education as any)?.items?.map((e: any) => ({
      institution: e.institution,
      area: e.area,
      studyType: e.studyType,
      date: e.date,
      summary: e.summary,
    })),
    certifications: (profile.sections?.certifications as any)?.items?.map((c: any) => ({
      name: c.name,
      issuer: c.issuer,
      date: c.date,
      summary: c.summary,
    })),
  };

  const template = await getEffectivePromptTemplate("tailoringPromptTemplate");

  let rendered = renderPromptTemplate(template, {
    jobDescription: jd,
    profileJson: JSON.stringify(relevantProfile, null, 2),
    outputLanguage,
    tone: writingStyle.tone,
    formality: writingStyle.formality,
    summaryMaxWordsLine:
      writingStyle.summaryMaxWords != null
        ? ` Maximum ${writingStyle.summaryMaxWords} ${writingStyle.summaryMaxWords === 1 ? "word" : "words"}.`
        : "",
    maxKeywordsPerSkillLine:
      writingStyle.maxKeywordsPerSkill != null
        ? `\n   - Maximum ${writingStyle.maxKeywordsPerSkill} ${writingStyle.maxKeywordsPerSkill === 1 ? "keyword" : "keywords"} per category. If a category has more, keep only the most JD-relevant ones.`
        : "",
    constraintsBullet: effectiveConstraints
      ? `- Additional constraints: ${effectiveConstraints}`
      : "",
    avoidTermsBullet: writingStyle.doNotUse
      ? `- Avoid these words or phrases: ${writingStyle.doNotUse}`
      : "",
  });

  if (successProfileJson) {
    rendered += `\n\n--- TARGET SUCCESS PROFILE ---\n${successProfileJson}\nUse this success profile to guide your tailoring. Reframe the experience bullets to highlight transferable skills that match these core requirements and terminology. Maintain strict factual integrity.`;
  }

  return rendered;
}

function sanitizeText(text: string): string {
  return text
    .replace(/\*\*[\s\S]*?\*\*/g, "") // remove markdown bold
    .trim();
}
