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

  const enrichedProfile = {
    ...profile,
    _discoveredExperiences: newExperiences,
  };

  return {
    success: true,
    data: {
      newExperiences,
      enrichedProfile,
    },
  };
}
