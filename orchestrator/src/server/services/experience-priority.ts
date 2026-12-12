import {
  EXPERIENCE_PRIORITY_UNKNOWN,
  type ExperiencePriority,
  type Job,
  type StoredExperiencePriority,
} from "@shared/types";

/**
 * Phrases that mark a role as entry level. "graduate" only counts when it
 * describes the hire (graduate program, new/recent graduates), never a degree
 * requirement such as "graduate degree" or "graduate studies".
 */
const ENTRY_LEVEL_PATTERNS = [
  /\bentry[\s-]?level\b/i,
  /\bnew[\s-]?grad(?:uate)?s?\b/i,
  /\brecent\s+grad(?:uate)?s?\b/i,
  /\bgraduate\s+(?:program(?:me)?|scheme|role|position|opportunit(?:y|ies)|intake|hire|trainee|engineer|developer|analyst|consultant)s?\b/i,
  /\b(?:early[\s-]career|campus\s+hire)\b/i,
  /\bfresher\b/i,
  /\bjunior\b/i,
  /\bjr\.?\s+(?:software|developer|engineer|analyst|data)\b/i,
  /\bintern(?:ship)?s?\b/i,
  /\bco-?op\b/i,
  /\b0\s*(?:[-–]|to)\s*1\s+years?\b/i,
  /\bno\s+(?:prior\s+)?experience\b/i,
];

// "3+ years", "3 years", "2-4 years", "3 to 5 yrs", "5 or more years".
const YEARS_REQUIREMENT_PATTERN =
  /\b(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:[-–]|to)\s*\d{1,2}\s*\+?\s*)?(?:or\s+more\s+)?(?:years?|yrs?)\b(?!\s+(?:ago|old)\b)/gi;

const MAX_PLAUSIBLE_YEARS = 20;

function hasEntryLevelPhrase(text: string): boolean {
  return ENTRY_LEVEL_PATTERNS.some((pattern) => pattern.test(text));
}

/** Smallest years-of-experience figure in the text, or null if none. */
function minimumYearsRequired(text: string): number | null {
  let minimum: number | null = null;
  for (const match of text.matchAll(YEARS_REQUIREMENT_PATTERN)) {
    const years = Number.parseInt(match[1] ?? "", 10);
    if (!Number.isFinite(years) || years > MAX_PLAUSIBLE_YEARS) continue;
    if (minimum === null || years < minimum) minimum = years;
  }
  return minimum;
}

function priorityForYears(years: number): ExperiencePriority {
  if (years <= 0) return "entry_level";
  if (years <= 2) return "1_2_years";
  if (years === 3) return "3_plus_years";
  if (years === 4) return "4_5_years";
  if (years <= 7) return "5_plus_years";
  return "8_plus_years";
}

export interface ExperienceDetectionInput {
  title?: string | null;
  jobDescription?: string | null;
  jobLevel?: string | null;
}

/**
 * Detects the experience category from raw job text.
 *
 * Order: an entry-level title or job level wins; otherwise the MINIMUM years
 * requirement anywhere in the text decides; otherwise an entry-level phrase in
 * the description. Returns null when nothing is detected.
 */
export function detectExperiencePriorityFromText(
  input: ExperienceDetectionInput,
): ExperiencePriority | null {
  const headline = [input.title, input.jobLevel].filter(Boolean).join(" ");
  const haystack = [input.title, input.jobDescription, input.jobLevel]
    .filter(Boolean)
    .join(" ");
  if (!haystack.trim()) return null;

  if (headline && hasEntryLevelPhrase(headline)) return "entry_level";

  const years = minimumYearsRequired(haystack);
  if (years !== null) return priorityForYears(years);

  return hasEntryLevelPhrase(haystack) ? "entry_level" : null;
}

/** Value persisted in jobs.experience_priority: a category or "unknown". */
export function computeStoredExperiencePriority(
  input: ExperienceDetectionInput,
): StoredExperiencePriority {
  return detectExperiencePriorityFromText(input) ?? EXPERIENCE_PRIORITY_UNKNOWN;
}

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

export function detectJobExperiencePriority(
  job: Job,
): ExperiencePriority | null {
  return detectExperiencePriorityFromText(job);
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
