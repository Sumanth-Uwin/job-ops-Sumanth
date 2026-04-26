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
