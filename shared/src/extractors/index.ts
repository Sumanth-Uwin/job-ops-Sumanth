import { z } from "zod";

export const EXTRACTOR_SOURCE_IDS = [
  "indeed",
  "linkedin",
  "glassdoor",
  "adzuna",
  "hiringcafe",
  "startupjobs",
  "workingnomads",
  "workday",
  "icims",
  "greenhouse",
  "lever",
  "ashby",
  "phenom",
  "successfactors",
  "bofa",
  "avature",
  "talentbrew",
  "firecrawl",
  "manual",
] as const;

export type ExtractorSourceId = (typeof EXTRACTOR_SOURCE_IDS)[number];

export interface ExtractorSourceMetadata {
  label: string;
  order: number;
  category: "pipeline" | "manual";
  requiresCredentials?: boolean;
  ukOnly?: boolean;
}

export const EXTRACTOR_SOURCE_METADATA: Record<
  ExtractorSourceId,
  ExtractorSourceMetadata
> = {
  indeed: { label: "Indeed", order: 20, category: "pipeline" },
  linkedin: { label: "LinkedIn", order: 30, category: "pipeline" },
  glassdoor: { label: "Glassdoor", order: 40, category: "pipeline" },
  adzuna: {
    label: "Adzuna",
    order: 60,
    category: "pipeline",
    requiresCredentials: true,
  },
  hiringcafe: { label: "Hiring Cafe", order: 70, category: "pipeline" },
  startupjobs: { label: "startup.jobs", order: 80, category: "pipeline" },
  workingnomads: {
    label: "Working Nomads",
    order: 90,
    category: "pipeline",
  },
  workday: {
    label: "Workday",
    order: 92,
    category: "manual",
  },
  icims: {
    label: "iCIMS",
    order: 94,
    category: "pipeline",
  },
  greenhouse: {
    label: "Greenhouse",
    order: 96,
    category: "pipeline",
  },
  lever: {
    label: "Lever",
    order: 97,
    category: "pipeline",
  },
  ashby: {
    label: "Ashby",
    order: 98,
    category: "pipeline",
  },
  phenom: {
    label: "Phenom",
    order: 99,
    category: "pipeline",
  },
  successfactors: {
    label: "SAP SuccessFactors",
    order: 99,
    category: "pipeline",
  },
  bofa: {
    label: "Bank of America",
    order: 99,
    category: "pipeline",
  },
  avature: {
    label: "Avature",
    order: 99,
    category: "pipeline",
  },
  talentbrew: {
    label: "TalentBrew",
    order: 99,
    category: "pipeline",
  },
  // Company careers pages without a known ATS. Read by the watchlist scheduler,
  // not by the pipeline run, so it is not a pipeline source.
  firecrawl: {
    label: "Company careers (Firecrawl)",
    order: 95,
    category: "manual",
  },
  manual: { label: "Manual", order: 100, category: "manual" },
};

export const PIPELINE_EXTRACTOR_SOURCE_IDS = EXTRACTOR_SOURCE_IDS.filter(
  (source) => EXTRACTOR_SOURCE_METADATA[source].category === "pipeline",
);

const extractorSourceTuple = EXTRACTOR_SOURCE_IDS as unknown as [
  ExtractorSourceId,
  ...ExtractorSourceId[],
];

export const extractorSourceEnum = z.enum(extractorSourceTuple);

export function isExtractorSourceId(value: string): value is ExtractorSourceId {
  return EXTRACTOR_SOURCE_IDS.includes(value as ExtractorSourceId);
}

export function sourceLabel(source: ExtractorSourceId): string {
  return EXTRACTOR_SOURCE_METADATA[source].label;
}

export function sortSources<T extends { source: ExtractorSourceId }>(
  values: T[],
): T[] {
  return [...values].sort(
    (left, right) =>
      EXTRACTOR_SOURCE_METADATA[left.source].order -
      EXTRACTOR_SOURCE_METADATA[right.source].order,
  );
}
