import type { ExperiencePriority, Job } from "@shared/types";

const ENTRY_LEVEL_PATTERNS = [
  /\bentry[\s-]?level\b/i,
  /\bgraduate\b/i,
  /\bnew grad\b/i,
  /\bfresher\b/i,
  /\bjunior\b/i,
  /\b0[-–]1\s+years?\b/i,
  /\b0\s+to\s+1\s+years?\b/i,
  /\bno experience\b/i,
];

const YEARS_PATTERNS: Array<{
  priority: ExperiencePriority;
  patterns: RegExp[];
}> = [
  {
    priority: "8_plus_years",
    patterns: [/\b8\+?\s*years?\b/i, /\b8\s+or more years?\b/i],
  },
  {
    priority: "5_plus_years",
    patterns: [
      /\b[567]\+?\s*years?\b/i,
      /\b5\s+or more years?\b/i,
      /\b6\s+or more years?\b/i,
      /\b7\s+or more years?\b/i,
    ],
  },
  {
    priority: "4_5_years",
    patterns: [/\b4[-–]5\s+years?\b/i, /\b4\s+to\s+5\s+years?\b/i],
  },
  {
    priority: "3_plus_years",
    patterns: [
      /\b3\+?\s*years?\b/i,
      /\b3\s+or more years?\b/i,
      /\b2[-–]3\s+years?\b/i,
      /\b2\s+to\s+3\s+years?\b/i,
    ],
  },
  {
    priority: "1_2_years",
    patterns: [
      /\b1[-–]2\s+years?\b/i,
      /\b1\s+to\s+2\s+years?\b/i,
      /\b1\+?\s*years?\b/i,
      /\b2\+?\s*years?\b/i,
    ],
  },
];

function toLabel(priority: ExperiencePriority): string {
  switch (priority) {
    case "entry_level":
      return "Entry level";
    case "1_2_years":
      return "1-2 years";
    case "3_plus_years":
      return "3+ years";
    case "4_5_years":
      return "4-5 years";
    case "5_plus_years":
      return "5+ years";
    case "8_plus_years":
      return "8+ years";
  }
}

export function detectJobExperiencePriority(job: Job): ExperiencePriority | null {
  const haystack = [job.title, job.jobDescription, job.jobLevel]
    .filter(Boolean)
    .join(" ");

  if (!haystack.trim()) return null;

  if (ENTRY_LEVEL_PATTERNS.some((pattern) => pattern.test(haystack))) {
    return "entry_level";
  }

  for (const group of YEARS_PATTERNS) {
    if (group.patterns.some((pattern) => pattern.test(haystack))) {
      return group.priority;
    }
  }

  return null;
}

export function applyExperiencePriorityAdjustment(args: {
  job: Job;
  score: number;
  reason: string;
  preferences?: ExperiencePriority[];
}): { score: number; reason: string } {
  const preferences = args.preferences?.filter(Boolean) ?? [];
  if (preferences.length === 0) {
    return { score: args.score, reason: args.reason };
  }

  const detected = detectJobExperiencePriority(args.job);
  if (!detected) {
    return { score: args.score, reason: args.reason };
  }

  const rank = preferences.indexOf(detected);
  let adjustedScore = args.score;
  let adjustmentNote: string | null = null;

  if (rank === 0) {
    adjustedScore += 12;
    adjustmentNote = `Boosted for matching your top experience preference (${toLabel(detected)}).`;
  } else if (rank === 1) {
    adjustedScore += 8;
    adjustmentNote = `Boosted for matching a high-priority experience target (${toLabel(detected)}).`;
  } else if (rank === 2) {
    adjustedScore += 4;
    adjustmentNote = `Slightly boosted for matching your selected experience range (${toLabel(detected)}).`;
  } else if (rank >= 3) {
    adjustedScore -= Math.min(12, (rank - 2) * 4);
    adjustmentNote = `Reduced because the role targets a lower-priority experience range for you (${toLabel(detected)}).`;
  } else {
    adjustedScore -= 15;
    adjustmentNote = `Reduced because the role targets ${toLabel(detected)}, which is outside your selected experience priorities.`;
  }

  return {
    score: Math.max(0, Math.min(100, adjustedScore)),
    reason: adjustmentNote ? `${args.reason} ${adjustmentNote}` : args.reason,
  };
}
