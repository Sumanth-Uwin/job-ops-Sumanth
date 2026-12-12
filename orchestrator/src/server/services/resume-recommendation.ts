import {
  getLatexResumeRecord,
  listLatexResumeRecords,
} from "@server/repositories/latex-resumes";
import type {
  Job,
  LatexResumeMatchScore,
  LatexResumeRecord,
  LatexResumeSummary,
} from "@shared/types";
import { scoreResumeMatchWithAi } from "./resume-match-ai";

export type ResumeRecommendation = {
  resumeId: string;
  resumeName: string;
  score: number;
};

export type ResumeMatch = ResumeRecommendation & LatexResumeMatchScore;

const STOPWORDS = new Set([
  "about",
  "across",
  "active",
  "agile",
  "also",
  "apply",
  "application",
  "apps",
  "based",
  "build",
  "building",
  "built",
  "candidate",
  "collaborate",
  "collaboration",
  "company",
  "consumer",
  "create",
  "creating",
  "decisions",
  "deep",
  "design",
  "developer",
  "development",
  "engineer",
  "engineering",
  "environment",
  "experience",
  "frontend",
  "full",
  "great",
  "help",
  "high",
  "join",
  "knowledge",
  "modern",
  "platform",
  "products",
  "quality",
  "responsibilities",
  "role",
  "shopping",
  "skills",
  "software",
  "strong",
  "team",
  "teams",
  "technical",
  "their",
  "through",
  "using",
  "users",
  "work",
  "years",
]);

const KEY_PHRASES = [
  "vue",
  "vue 2",
  "vue 3",
  "composition api",
  "react",
  "next js",
  "angular",
  "typescript",
  "javascript",
  "node",
  "node js",
  "laravel",
  "php",
  "wordpress",
  "shopify",
  "inertia",
  "graphql",
  "apollo",
  "webpack",
  "vite",
  "jest",
  "pinia",
  "vuex",
  "tailwind",
  "css",
  "html",
  "postgresql",
  "postgres",
  "mysql",
  "mongodb",
  "redis",
  "docker",
  "kubernetes",
  "aws",
  "ci cd",
  "rest api",
  "microservices",
  "full stack",
  "backend",
  "frontend",
] as const;

/**
 * Split text into lowercase alphanumeric tokens (>= 3 chars, stopwords removed).
 * Shared with the heuristic job scorer so both use identical whole-token rules.
 */
export function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

function extractResumeText(resume: LatexResumeRecord): string {
  return resume.files.map((file) => file.content).join("\n");
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\W_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getWeightedResumeText(resume: LatexResumeRecord): string {
  const chunks: string[] = [resume.name];

  for (const file of resume.files) {
    const lowerPath = file.path.toLowerCase();
    const weight = lowerPath.includes("skills")
      ? 4
      : lowerPath.includes("experience") || lowerPath.includes("project")
        ? 3
        : lowerPath.includes("header")
          ? 2
          : 1;

    for (let index = 0; index < weight; index += 1) {
      chunks.push(file.content);
    }
  }

  return chunks.join("\n");
}

function extractMatchedPhrases(value: string): string[] {
  const normalized = normalizeText(value);
  return KEY_PHRASES.filter((phrase) => normalized.includes(phrase));
}

function extractRoleSignals(job: Job): string[] {
  const source = normalizeText(
    [job.title, job.jobDescription, job.jobFunction, job.jobLevel]
      .filter(Boolean)
      .join(" "),
  );

  const signals = new Set<string>();
  if (source.includes("frontend")) signals.add("frontend");
  if (source.includes("backend")) signals.add("backend");
  if (source.includes("full stack") || source.includes("fullstack")) {
    signals.add("full stack");
  }
  if (source.includes("devops")) signals.add("devops");
  if (source.includes("data engineer")) signals.add("data engineer");
  if (source.includes("software engineer")) signals.add("software engineer");
  return Array.from(signals);
}

function scoreResumeAgainstJob(job: Job, resume: LatexResumeRecord): number {
  const jobText = [
    job.title,
    job.employer,
    job.location,
    job.jobDescription,
    job.skills,
  ]
    .filter(Boolean)
    .join(" ");
  const jobTokens = new Set(tokenize(jobText));
  if (jobTokens.size === 0) return 0;

  const resumeText = getWeightedResumeText(resume);
  const resumeTokens = new Set(tokenize(resumeText));
  if (resumeTokens.size === 0) return 0;

  let tokenMatches = 0;
  for (const token of jobTokens) {
    if (resumeTokens.has(token)) tokenMatches += 1;
  }

  const tokenCoverage = tokenMatches / jobTokens.size;

  const jobPhrases = extractMatchedPhrases(jobText);
  const resumePhraseSource = normalizeText(
    `${resume.name}\n${extractResumeText(resume)}`,
  );
  const matchedPhraseCount = jobPhrases.filter((phrase) =>
    resumePhraseSource.includes(phrase),
  ).length;
  const phraseCoverage =
    jobPhrases.length > 0 ? matchedPhraseCount / jobPhrases.length : 0;

  const roleSignals = extractRoleSignals(job);
  const roleMatchCount = roleSignals.filter((signal) =>
    resumePhraseSource.includes(signal),
  ).length;
  const roleCoverage =
    roleSignals.length > 0 ? roleMatchCount / roleSignals.length : 0;

  const resumeNameNormalized = normalizeText(resume.name);
  const titleBoost =
    resumeNameNormalized.includes(normalizeText(job.title)) ||
    roleSignals.some((signal) => resumeNameNormalized.includes(signal))
      ? 0.15
      : 0;

  const score =
    phraseCoverage * 55 +
    roleCoverage * 20 +
    tokenCoverage * 25 +
    titleBoost * 100;

  return Math.min(100, Math.round(score));
}

export async function recommendResumeForJob(
  job: Job,
): Promise<ResumeRecommendation | null> {
  const matches = await listResumeMatchesForJob(job);
  return matches[0]
    ? {
        resumeId: matches[0].resumeId,
        resumeName: matches[0].resumeName,
        score: matches[0].score,
      }
    : null;
}

export async function listResumeMatchesForJob(
  job: Job,
  options?: { useAi?: boolean },
): Promise<ResumeMatch[]> {
  if (!options?.useAi && job.resumeMatches && job.resumeMatches.length > 0) {
    return [...job.resumeMatches].sort(
      (left, right) => right.score - left.score,
    );
  }

  const summaries = await listLatexResumeRecords();
  if (summaries.length === 0) return [];

  const records = await Promise.all(
    summaries.map(async (summary) => ({
      summary,
      record: await getLatexResumeRecord(summary.id),
    })),
  );

  const matches = records
    .filter(
      (
        entry,
      ): entry is { summary: LatexResumeSummary; record: LatexResumeRecord } =>
        Boolean(entry.record),
    )
    .map(({ summary, record }) => ({
      resumeId: record.id,
      resumeName: record.name,
      score: scoreResumeAgainstJob(job, record),
      entryFile: summary.entryFile,
      fileCount: summary.fileCount,
      pdfUrl: summary.pdfUrl,
      compileError: summary.compileError,
    }))
    .sort((left, right) => right.score - left.score);

  if (!options?.useAi) {
    return matches;
  }

  const aiScored = await Promise.all(
    matches.map(async (match) => {
      const record = records.find(
        (entry) => entry.record?.id === match.resumeId,
      )?.record;
      if (!record) return match;
      const aiResult = await scoreResumeMatchWithAi({ job, resume: record });
      if (!aiResult) return match;
      return {
        ...match,
        score: aiResult.score,
        reason: aiResult.reason,
      };
    }),
  );

  return aiScored.sort((left, right) => right.score - left.score);
}
