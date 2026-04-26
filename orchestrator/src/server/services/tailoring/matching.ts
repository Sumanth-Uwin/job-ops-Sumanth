/**
 * Matching logic for Phase 3 (Assembly)
 * Scores how well a resume bullet matches a JD requirement
 */

/**
 * Score a resume bullet against a requirement
 * Returns 0-100 confidence score
 */
export function scoreBulletMatch(
  bullet: string,
  jdKeywords: string[],
  requirement: string
): number {
  if (!bullet || !jdKeywords.length) return 0;

  const bulletLower = bullet.toLowerCase();
  const requirementLower = requirement.toLowerCase();

  // Count direct keyword matches
  const directKeywordMatches = jdKeywords.filter((kw) =>
    bulletLower.includes(kw.toLowerCase())
  ).length;

  // Check for partial keyword matches (any word from the keyword phrase)
  let partialKeywordMatches = 0;
  for (const kw of jdKeywords) {
    if (directKeywordMatches > 0 && jdKeywords.indexOf(kw) < directKeywordMatches) {
      continue; // Skip already counted
    }
    const kwWords = kw.toLowerCase().split(/\s+/);
    const keywordWordMatches = kwWords.filter((word) =>
      bulletLower.includes(word)
    ).length;
    // If we match at least one word from the keyword phrase, it's a partial match
    if (keywordWordMatches > 0) {
      partialKeywordMatches++;
    }
  }

  // Check for requirement mention
  const requirementMatch = bulletLower.includes(requirementLower) ? 1 : 0;

  // Check for requirement words in bullet (filter out small words)
  const requirementWords = requirementLower
    .split(/\s+/)
    .filter((w) => w.length > 2 && w !== "for" && w !== "and" && w !== "the");
  const matchedRequirementWords = requirementWords.filter((word) =>
    bulletLower.includes(word)
  ).length;
  const requirementWordCoverage =
    requirementWords.length > 0 ? matchedRequirementWords / requirementWords.length : 0;

  // Check for conceptually related terms (e.g., CI/CD relates to automation)
  const conceptMatches = calculateConceptMatches(bulletLower, requirementLower);

  // Length signal (too short = weak signal)
  const lengthPenalty = bullet.length < 30 ? 0.7 : 1;

  // Scoring strategy with three tiers:
  let baseScore = 0;

  if (directKeywordMatches === jdKeywords.length) {
    // DIRECT: All keywords matched
    baseScore = 0.95;
  } else if (directKeywordMatches > 0) {
    // HIGH DIRECT: Most keywords matched
    baseScore = 0.8 + (directKeywordMatches / jdKeywords.length) * 0.15;
  } else if (partialKeywordMatches === jdKeywords.length) {
    // TRANSFERABLE: All keywords have at least one word match
    baseScore = 0.75;
  } else if (partialKeywordMatches > jdKeywords.length * 0.5) {
    // MEDIUM TRANSFERABLE: Most keyword phrases partially matched
    baseScore = 0.7 + (partialKeywordMatches / jdKeywords.length) * 0.08;
  } else if (partialKeywordMatches > 0) {
    // LOW TRANSFERABLE: Some keywords partially matched
    baseScore = 0.65 + (partialKeywordMatches / jdKeywords.length) * 0.1;
  } else if (requirementWordCoverage > 0.5) {
    // ADJACENT: Good requirement word coverage
    baseScore = 0.65 * requirementWordCoverage;
  } else if (requirementWordCoverage > 0) {
    // WEAK: Some requirement words matched
    baseScore = 0.4 * requirementWordCoverage;
  } else if (conceptMatches > 0) {
    // ADJACENT: Conceptually related terms
    baseScore = 0.65;
  } else {
    // NO MATCH
    baseScore = 0;
  }

  // Boost if exact requirement is mentioned
  if (requirementMatch && baseScore < 0.95) {
    baseScore = Math.min(0.99, baseScore + 0.15);
  }

  const finalScore = Math.min(100, Math.round(baseScore * lengthPenalty * 100));

  // Classify into bands
  if (finalScore >= 85) return 90; // Direct
  if (finalScore >= 70) return 78; // Transferable
  if (finalScore >= 60) return 65; // Adjacent
  return finalScore; // Weak/gap
}

/**
 * Calculate conceptual matches between bullet and requirement
 * E.g., CI/CD relates to automation, pipeline relates to testing infrastructure
 */
function calculateConceptMatches(bulletLower: string, requirementLower: string): number {
  const conceptMap: { [key: string]: string[] } = {
    "ci/cd": ["automation", "testing", "pipeline", "pipeline", "deploy", "release"],
    "pipeline": ["automation", "testing", "infrastructure"],
    "automation": ["testing", "scripts", "workflow", "pipeline"],
    "testing": ["automation", "qa", "quality", "pipeline", "ci/cd"],
  };

  let matches = 0;
  for (const [concept, relatedTerms] of Object.entries(conceptMap)) {
    if (bulletLower.includes(concept)) {
      matches += relatedTerms.filter((term) => requirementLower.includes(term)).length;
    }
  }
  return Math.min(1, matches / 10); // Cap at 1 for partial scoring
}

/**
 * Calculate overall coverage percentage
 * Returns 0-100 representing % of JD requirements covered
 */
export function calculateOverallCoverage(
  scores: number[],
  threshold: number = 60
): number {
  if (scores.length === 0) return 0;
  const coveredCount = scores.filter((s) => s >= threshold).length;
  return Math.round((coveredCount / scores.length) * 100);
}

/**
 * Classify scores into match breakdown
 */
export function classifyMatches(scores: number[]): {
  direct: number;
  transferable: number;
  adjacent: number;
} {
  return {
    direct: scores.filter((s) => s >= 85).length,
    transferable: scores.filter((s) => s >= 60 && s < 85).length,
    adjacent: 0, // Adjacent scores are handled separately in the scoring context
  };
}
