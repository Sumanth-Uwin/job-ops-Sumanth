/**
 * Autofill service — pre-generates answer plans for job application forms.
 *
 * Flow:
 *   1. Parse apply-details.txt into a structured profile
 *   2. Call Claude (via LlmService) to map profile fields to common form labels
 *   3. Store the answer plan as JSON in jobs.autofill_plan
 *
 * The Chrome extension fetches the stored plan and does label-matching at
 * runtime — no LLM call happens at form-fill time.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { logger } from "@infra/logger";
import { updateJob } from "@server/repositories/jobs";
import type { Job } from "@shared/types";
import { LlmService } from "./llm/service";
import type { JsonSchemaDefinition } from "./llm/types";

export interface AutofillAnswer {
  label: string;
  value: string;
  type: "text" | "select" | "radio" | "checkbox" | "textarea" | "file";
  confidence: number;
  hint?: string;
}

export interface AutofillPlan {
  jobId: string;
  company: string;
  role: string;
  answers: AutofillAnswer[];
  coverAnswers: Record<string, string>;
  generatedAt: string;
}

const AUTOFILL_SCHEMA: JsonSchemaDefinition = {
  name: "autofill_plan",
  schema: {
    type: "object",
    properties: {
      answers: {
        type: "array",
        items: {
          type: "object",
          properties: {
            label: { type: "string" },
            value: { type: "string" },
            type: {
              type: "string",
              enum: ["text", "select", "radio", "checkbox", "textarea", "file"],
            },
            confidence: { type: "number" },
            hint: { type: "string" },
          },
          required: ["label", "value", "type", "confidence"],
          additionalProperties: false,
        },
      },
    },
    required: ["answers"],
    additionalProperties: false,
  },
};

function parseApplyDetails(raw: string): Record<string, string> {
  const profile: Record<string, string> = {};
  const lines = raw.split("\n");
  let currentQ = "";
  let currentA = "";
  let inAnswer = false;

  for (const line of lines) {
    if (line.startsWith("#") || line.trim() === "") {
      if (inAnswer && currentQ) {
        profile[`qa:${currentQ.trim()}`] = currentA.trim();
        currentQ = "";
        currentA = "";
        inAnswer = false;
      }
      continue;
    }

    if (line.startsWith("Q:")) {
      if (inAnswer && currentQ) {
        profile[`qa:${currentQ.trim()}`] = currentA.trim();
        currentA = "";
      }
      currentQ = line.slice(2).trim();
      inAnswer = false;
      continue;
    }

    if (line.startsWith("A:") && currentQ) {
      currentA = line.slice(2).trim();
      inAnswer = true;
      continue;
    }

    if (inAnswer) {
      currentA += " " + line.trim();
      continue;
    }

    const colonIdx = line.indexOf(":");
    if (colonIdx > 0) {
      const key = line.slice(0, colonIdx).trim();
      const value = line.slice(colonIdx + 1).trim();
      if (key && value) profile[key] = value;
    }
  }

  if (inAnswer && currentQ) {
    profile[`qa:${currentQ.trim()}`] = currentA.trim();
  }

  return profile;
}

function readApplyDetails(): Record<string, string> {
  const candidates = [
    process.env.APPLY_DETAILS_PATH,
    join(process.cwd(), "..", "..", "..", "careerops", "career-ops", "config", "apply-details.txt"),
    join(process.cwd(), "..", "..", "careerops", "career-ops", "config", "apply-details.txt"),
    join(process.cwd(), "config", "apply-details.txt"),
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    try {
      return parseApplyDetails(readFileSync(p, "utf8"));
    } catch {
      // try next
    }
  }

  logger.warn("apply-details.txt not found, using empty profile");
  return {};
}

function buildPrompt(profile: Record<string, string>, job: Job): string {
  const profileLines = Object.entries(profile)
    .filter(([k]) => !k.startsWith("qa:"))
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");

  const qaLines = Object.entries(profile)
    .filter(([k]) => k.startsWith("qa:"))
    .map(([k, v]) => `Q: ${k.slice(3)}\nA: ${v}`)
    .join("\n\n");

  return JSON.stringify({
    task: "Generate an autofill answer plan for a job application form.",
    instructions: [
      "Generate one answer entry per form field using the profile data below. Always generate answers for ALL fields listed — the profile has all the data you need.",
      "Phone number: digits only, no country code, no dashes, no spaces. e.g. 4373299563",
      "Do NOT use placeholders like <UNKNOWN>. If a value is truly missing, skip that specific field only.",
      "Generate answers for ALL of these fields (use exact label strings): First Name, Last Name, Email, Email Address, Phone, Phone Number, Telephone, Address, Address Line 1, Street Address, City, State, Province, Province or Territory, Postal Code, Zip Code, Country, LinkedIn, LinkedIn URL, GitHub, GitHub URL, Portfolio, Website, Work Authorization, Authorized to Work in Canada, Visa Sponsorship, Requires Sponsorship, Salary, Salary Expectation, Expected Salary, Start Date, Available Start Date, Years of Experience, Degree, Highest Degree, University, School, Major, Field of Study, Graduation Year, Cover Letter, Why do you want to work here, Tell me about yourself, Strengths, Greatest Strengths.",
      "Tailor 'Why do you want to work here?' and cover letter to the specific company and role.",
      "Confidence: 1.0=exact match, 0.8=close match.",
    ],
    profile: profileLines,
    qa_answers: qaLines,
    job: {
      company: job.employer,
      role: job.title,
      location: job.location,
      salary: job.salary ?? `${job.salaryMinAmount ?? ""}–${job.salaryMaxAmount ?? ""} ${job.salaryCurrency ?? ""}`.trim(),
      description_excerpt: (job.jobDescription ?? "").slice(0, 1200),
    },
  });
}

export async function prepareAutofillPlan(job: Job): Promise<void> {
  await updateJob(job.id, { autofillStatus: "preparing" });

  try {
    const profile = readApplyDetails();
    const prompt = buildPrompt(profile, job);

    const llm = new LlmService();
    const result = await llm.callJson<{ answers: AutofillAnswer[] }>({
      model: "claude-haiku-4-5-20251001",
      messages: [{ role: "user", content: prompt }],
      jsonSchema: AUTOFILL_SCHEMA,
      maxRetries: 2,
      jobId: job.id,
    });

    if (!result.success) {
      throw new Error(result.error);
    }

    const plan: AutofillPlan = {
      jobId: job.id,
      company: job.employer,
      role: job.title,
      answers: result.data.answers,
      coverAnswers: Object.fromEntries(
        Object.entries(profile)
          .filter(([k]) => k.startsWith("qa:"))
          .map(([k, v]) => [k.slice(3), v]),
      ),
      generatedAt: new Date().toISOString(),
    };

    await updateJob(job.id, {
      autofillStatus: "ready",
      autofillPlan: JSON.stringify(plan),
      autofillError: null,
      autofillPreparedAt: new Date().toISOString(),
    });

    logger.info("Autofill plan generated", { jobId: job.id, company: job.employer, role: job.title, answerCount: plan.answers.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("Autofill plan generation failed", { jobId: job.id, error: message });
    await updateJob(job.id, { autofillStatus: "error", autofillError: message });
  }
}
