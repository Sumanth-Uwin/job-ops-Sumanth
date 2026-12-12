/**
 * Deterministic, personalized job scorer (no LLM).
 *
 * Compares the user's profile (skills, experience/project text) against the
 * job (title, skills, level, experience range, description) using whole-token
 * matching. Also hosts the shared missing-salary penalty so every scoring path
 * (LLM, mock, heuristic) applies identical adjustments.
 */

import { logger } from "@infra/logger";
import type { ExperiencePriority, Job } from "@shared/types";
import { applyExperiencePriorityAdjustment } from "./experience-priority";
import { tokenize } from "./resume-recommendation";

export interface SuitabilityResult {
  score: number; // 0-100
  reason: string;
}

export type SalaryPenaltySettings = {
  penalizeMissingSalary: boolean;
  missingSalaryPenalty: number;
};

export type HeuristicScoringOptions = Partial<SalaryPenaltySettings> & {
  experiencePriorities?: ExperiencePriority[];
};

/** True for null, empty or whitespace-only salary. */
export function isSalaryMissing(salary: string | null): boolean {
  return salary === null || salary.trim() === "";
}

/** Apply the missing-salary penalty to a score if enabled. */
export function applySalaryPenalty(
  job: Job,
  originalScore: number,
  originalReason: string,
  settings: SalaryPenaltySettings,
): { score: number; reason: string; penaltyApplied: boolean } {
  if (!settings.penalizeMissingSalary || !isSalaryMissing(job.salary)) {
    return {
      score: originalScore,
      reason: originalReason,
      penaltyApplied: false,
    };
  }

  const penalty = settings.missingSalaryPenalty;
  const adjustedScore = Math.max(0, originalScore - penalty);
  const penaltyText = `Score reduced by ${penalty} points due to missing salary information.`;

  logger.info("Applied salary penalty", {
    jobId: job.id,
    originalScore,
    penalty,
    finalScore: adjustedScore,
  });

  return {
    score: adjustedScore,
    reason: `${originalReason} ${penaltyText}`,
    penaltyApplied: true,
  };
}

type ProfileSkill = { label: string; tokens: string[] };

type ProfileShape = {
  basics?: { label?: unknown; summary?: unknown; headline?: unknown };
  sections?: {
    summary?: { content?: unknown };
    skills?: { items?: unknown[] };
    experience?: { items?: unknown[] };
    projects?: { items?: unknown[] };
  };
};

const SKILL_WEIGHT = 60;
const BACKGROUND_WEIGHT = 25;
const TITLE_WEIGHT = 15;
/** Number of matched skills that earns the full skill component. */
const SKILL_SATURATION = 6;
/** Fraction of job tokens covered by profile background that earns full credit. */
const BACKGROUND_SATURATION = 0.4;
const MAX_LISTED_SKILLS = 6;

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(asText).join(" ");
  return "";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function collectProfileSkills(profile: ProfileShape): ProfileSkill[] {
  const items = Array.isArray(profile.sections?.skills?.items)
    ? profile.sections.skills.items
    : [];
  const labels: string[] = [];
  for (const raw of items) {
    if (typeof raw === "string") {
      labels.push(raw);
      continue;
    }
    const item = asRecord(raw);
    if (!item) continue;
    if (typeof item.name === "string") labels.push(item.name);
    if (Array.isArray(item.keywords)) {
      for (const kw of item.keywords)
        if (typeof kw === "string") labels.push(kw);
    }
  }

  const seen = new Set<string>();
  const skills: ProfileSkill[] = [];
  for (const label of labels) {
    const tokens = Array.from(new Set(tokenize(label)));
    if (tokens.length === 0) continue; // too short / stopword-only to match reliably
    const key = tokens.join(" ");
    if (seen.has(key)) continue;
    seen.add(key);
    skills.push({ label: label.trim(), tokens });
  }
  return skills;
}

function collectBackgroundText(profile: ProfileShape): string {
  const chunks: string[] = [
    asText(profile.basics?.label),
    asText(profile.basics?.headline),
    asText(profile.basics?.summary),
    asText(profile.sections?.summary?.content),
  ];
  const sectionItems = [
    ...(Array.isArray(profile.sections?.experience?.items)
      ? profile.sections.experience.items
      : []),
    ...(Array.isArray(profile.sections?.projects?.items)
      ? profile.sections.projects.items
      : []),
  ];
  for (const raw of sectionItems) {
    const item = asRecord(raw);
    if (!item) continue;
    for (const field of [
      "position",
      "name",
      "summary",
      "description",
      "keywords",
      "highlights",
    ]) {
      chunks.push(asText(item[field]));
    }
  }
  return chunks.join(" ");
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Score a job against the user's profile without calling an LLM.
 *
 * Pure and synchronous. Score = skill overlap (0-60) + background keyword
 * overlap (0-25) + title overlap (0-15), then the same missing-salary penalty
 * and experience-priority adjustment used by the LLM path.
 */
export function scoreJobHeuristic(
  job: Job,
  profile: Record<string, unknown>,
  options?: HeuristicScoringOptions,
): SuitabilityResult {
  const p = profile as ProfileShape;
  const jobTokens = new Set(
    tokenize(
      [
        job.title,
        job.skills,
        job.jobLevel,
        job.experienceRange,
        job.jobFunction,
        job.jobDescription,
      ]
        .filter(Boolean)
        .join(" "),
    ),
  );

  const skills = collectProfileSkills(p);
  const matchedSkills = skills.filter((skill) =>
    skill.tokens.every((token) => jobTokens.has(token)),
  );

  const backgroundTokens = new Set(tokenize(collectBackgroundText(p)));
  for (const skill of skills) {
    for (const token of skill.tokens) backgroundTokens.add(token);
  }

  let backgroundOverlap = 0;
  for (const token of jobTokens) {
    if (backgroundTokens.has(token)) backgroundOverlap += 1;
  }
  const backgroundCoverage =
    jobTokens.size > 0 ? backgroundOverlap / jobTokens.size : 0;

  const titleTokens = Array.from(new Set(tokenize(job.title ?? "")));
  const titleMatches = titleTokens.filter((t) => backgroundTokens.has(t));
  const titleCoverage =
    titleTokens.length > 0 ? titleMatches.length / titleTokens.length : 0;

  const skillTarget = Math.max(1, Math.min(SKILL_SATURATION, skills.length));
  const skillComponent =
    skills.length > 0
      ? SKILL_WEIGHT * Math.min(1, matchedSkills.length / skillTarget)
      : 0;
  const backgroundComponent =
    BACKGROUND_WEIGHT * Math.min(1, backgroundCoverage / BACKGROUND_SATURATION);
  const titleComponent = TITLE_WEIGHT * titleCoverage;

  const baseScore = clamp(
    skillComponent + backgroundComponent + titleComponent,
  );

  const listed = matchedSkills.slice(0, MAX_LISTED_SKILLS).map((s) => s.label);
  const more =
    matchedSkills.length > MAX_LISTED_SKILLS
      ? ` (+${matchedSkills.length - MAX_LISTED_SKILLS} more)`
      : "";
  const skillText =
    skills.length === 0
      ? "no profile skills to compare"
      : matchedSkills.length > 0
        ? `matched skills: ${listed.join(", ")}${more}; ${matchedSkills.length} of ${skills.length} profile skills`
        : `no profile skills found in the job; 0 of ${skills.length} profile skills`;
  const baseReason = `Heuristic score (no LLM): ${skillText}; title overlap ${titleMatches.length}/${titleTokens.length}.`;

  const penalty = applySalaryPenalty(job, baseScore, baseReason, {
    penalizeMissingSalary: options?.penalizeMissingSalary ?? false,
    missingSalaryPenalty: options?.missingSalaryPenalty ?? 0,
  });

  return applyExperiencePriorityAdjustment({
    job,
    score: penalty.score,
    reason: penalty.reason,
    preferences: options?.experiencePriorities,
  });
}
