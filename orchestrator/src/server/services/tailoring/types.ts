/**
 * Core types for phased tailoring API
 */

export type RequirementMatch = "direct" | "transferable" | "adjacent" | "hard_gap";
export type FitVerdict = "strong_fit" | "reasonable_fit" | "weak_fit" | "not_viable";
export type GapSeverity = "critical" | "important" | "nice_to_have";

/**
 * A single requirement from the JD with classification against candidate
 */
export interface CoreRequirement {
  requirement: string;
  match: RequirementMatch;
  evidence: string;
}

/**
 * Success profile: What makes candidates successful for this role
 * Output of Endpoint 1, input to Endpoints 2 & 3
 */
export interface SuccessProfile {
  coreRequirements: CoreRequirement[];
  culturalFitSignals: string[];
  keyTerminology: string[];
  roleArchetype: string;
  overallFitVerdict: FitVerdict;
}

/**
 * A gap between candidate and JD
 */
export interface Gap {
  gap: string;
  severity: GapSeverity;
}

/**
 * A discovered experience
 */
export interface DiscoveredExperience {
  description: string;
  bullet: string;
  addressesGaps: string[];
}

/**
 * Matching analysis: Transparent scoring for Endpoint 3
 */
export interface MatchingAnalysis {
  overallCoverage: number; // 0-100
  matchBreakdown: {
    direct: number;
    transferable: number;
    adjacent: number;
  };
  unaddressedGaps: string[];
  recommendation: string;
}

/**
 * Tailored resume content (Endpoint 3 output)
 */
export interface TailoredData {
  headline: string;
  summary: string;
  skills: Array<{ name: string; keywords: string[] }>;
  experience: Array<{ company: string; position: string; summary: string }>;
}

/**
 * Endpoint 1 response: Analyze Job
 */
export type AnalyzeJobResponse =
  | {
      success: true;
      data: {
        successProfile: SuccessProfile;
        gaps: Gap[];
        viability?: "viable" | "not_viable";
      };
      error?: never;
    }
  | {
      success: false;
      error: string;
      data?: never;
    };

/**
 * Endpoint 2 response: Discover Experiences
 */
export type DiscoverExperiencesResponse =
  | {
      success: true;
      data: {
        newExperiences: DiscoveredExperience[];
        enrichedProfile: any; // TODO: import and use ResumeProfile type
      };
      error?: never;
    }
  | {
      success: false;
      error: string;
      data?: never;
    };

/**
 * Endpoint 3 response: Tailor Resume
 */
export type TailorResumeResponse =
  | {
      success: true;
      data: TailoredData & { matchingAnalysis: MatchingAnalysis };
      error?: never;
    }
  | {
      success: false;
      error: string;
      data?: never;
    };
