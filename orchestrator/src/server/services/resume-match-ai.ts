import { logger } from "@infra/logger";
import type { Job, LatexResumeRecord } from "@shared/types";
import { LlmService } from "./llm/service";
import { resolveLlmModel } from "./modelSelection";
import type { JsonSchemaDefinition } from "./llm/types";

const RESUME_MATCH_SCHEMA: JsonSchemaDefinition = {
  name: "resume_match_score",
  schema: {
    type: "object",
    properties: {
      score: {
        type: "integer",
        description: "Resume-to-job match score from 0 to 100",
      },
      reason: {
        type: "string",
        description: "Short explanation for the score",
      },
    },
    required: ["score", "reason"],
    additionalProperties: false,
  },
};

function buildResumeMatchPrompt(job: Job, resume: LatexResumeRecord): string {
  const resumeText = resume.files
    .map((file) => `FILE: ${file.path}\n${file.content}`)
    .join("\n\n");

  return `
You are evaluating how well one specific uploaded resume matches a job description.
Score the RESUME itself, not the person in the abstract.

SCORING CRITERIA:
- Required stack and framework match: 0-40
- Relevant role and project alignment: 0-25
- Experience/seniority alignment shown in the resume: 0-20
- Location/domain/supporting context: 0-15

JOB:
Title: ${job.title}
Employer: ${job.employer}
Location: ${job.location || "Not specified"}
Description:
${job.jobDescription || "No description available"}

RESUME NAME:
${resume.name}

RESUME CONTENT:
${resumeText}

Return only JSON:
{"score": <integer 0-100>, "reason": "<short explanation>"}
`.trim();
}

export async function scoreResumeMatchWithAi(args: {
  job: Job;
  resume: LatexResumeRecord;
}): Promise<{ score: number; reason: string } | null> {
  try {
    const model = await resolveLlmModel("scoring");
    const llm = new LlmService();
    const result = await llm.callJson<{ score: number; reason: string }>({
      model,
      messages: [
        {
          role: "user",
          content: buildResumeMatchPrompt(args.job, args.resume),
        },
      ],
      jsonSchema: RESUME_MATCH_SCHEMA,
      maxRetries: 1,
      jobId: args.job.id,
    });

    if (!result.success) {
      logger.warn("AI resume match scoring failed; using heuristic fallback", {
        jobId: args.job.id,
        resumeId: args.resume.id,
        error: result.error,
      });
      return null;
    }

    return {
      score: Math.max(0, Math.min(100, Math.round(result.data.score))),
      reason: result.data.reason || "AI resume match score",
    };
  } catch (error) {
    logger.warn("AI resume match scoring errored; using heuristic fallback", {
      jobId: args.job.id,
      resumeId: args.resume.id,
      error,
    });
    return null;
  }
}
