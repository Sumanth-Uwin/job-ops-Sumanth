import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LatexProfileDocument,
  LatexResumeFile,
  LatexResumeRecord,
  LatexResumeSummary,
  ResumeProfile,
} from "@shared/types";
import { createJob as makeJob } from "@shared/testing/factories";
import type { ResumeMatch } from "./resume-recommendation";
import { clearProfileCache, getProfile } from "./profile";

vi.mock("../repositories/jobs");
vi.mock("../repositories/latex-resumes");
vi.mock("./local-profile");
vi.mock("./resume-recommendation");
vi.mock("./latex-parser");

import { getJobById } from "../repositories/jobs";
import {
  getLatexResumeRecord,
  listLatexResumeRecords,
} from "../repositories/latex-resumes";
import { getStoredLatexProfile } from "./local-profile";
import { listResumeMatchesForJob } from "./resume-recommendation";
import { parseLatexToProfile } from "./latex-parser";

const mockProfile: ResumeProfile = {
  basics: { name: "Test User" },
};

const mockFiles: LatexResumeFile[] = [
  { path: "main.tex", content: "\\documentclass{article}" },
];

const mockSummary: LatexResumeSummary = {
  id: "rec-1",
  name: "Test Resume",
  entryFile: "main.tex",
  fileCount: 1,
  pdfUrl: null,
  compileError: null,
  createdAt: "2024-01-01T00:00:00Z",
  updatedAt: "2024-01-01T00:00:00Z",
};

const mockRecord: LatexResumeRecord = {
  ...mockSummary,
  files: mockFiles,
};

const mockLatexProfileDoc: LatexProfileDocument = {
  latex: "\\documentclass{article}",
  profile: mockProfile,
  updatedAt: "2024-01-01T00:00:00Z",
};

describe("getProfile", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    clearProfileCache();
    vi.mocked(listLatexResumeRecords).mockResolvedValue([]);
    vi.mocked(getLatexResumeRecord).mockResolvedValue(null);
    vi.mocked(getStoredLatexProfile).mockResolvedValue(null);
    vi.mocked(parseLatexToProfile).mockReturnValue(mockProfile);
  });

  it("returns profile from stored latex document when no records exist", async () => {
    vi.mocked(getStoredLatexProfile).mockResolvedValue(mockLatexProfileDoc);

    const profile = await getProfile();

    expect(profile).toEqual(mockProfile);
  });

  it("returns profile from first latex resume record", async () => {
    vi.mocked(listLatexResumeRecords).mockResolvedValue([mockSummary]);
    vi.mocked(getLatexResumeRecord).mockResolvedValue(mockRecord);

    const profile = await getProfile();

    expect(getLatexResumeRecord).toHaveBeenCalledWith("rec-1");
    expect(parseLatexToProfile).toHaveBeenCalledWith(mockFiles);
    expect(profile).toEqual(mockProfile);
  });

  it("throws when no latex profile or records are configured", async () => {
    await expect(getProfile()).rejects.toThrow(
      "Local LaTeX profile is not configured. Upload and save a LaTeX resume first.",
    );
  });

  it("uses job-matched resume when jobId is provided and a match is found", async () => {
    const job = makeJob({ id: "job-1" });
    const matchedSummary: LatexResumeSummary = { ...mockSummary, id: "rec-match" };
    const matchedRecord: LatexResumeRecord = { ...matchedSummary, files: mockFiles };
    const match: ResumeMatch = {
      resumeId: "rec-match",
      resumeName: "Matched Resume",
      score: 0.9,
      entryFile: "main.tex",
      fileCount: 1,
      pdfUrl: null,
      compileError: null,
    };

    vi.mocked(getJobById).mockResolvedValue(job);
    vi.mocked(listResumeMatchesForJob).mockResolvedValue([match]);
    vi.mocked(getLatexResumeRecord).mockResolvedValue(matchedRecord);

    const profile = await getProfile(false, "job-1");

    expect(getJobById).toHaveBeenCalledWith("job-1");
    expect(listResumeMatchesForJob).toHaveBeenCalledWith(job);
    expect(getLatexResumeRecord).toHaveBeenCalledWith("rec-match");
    expect(parseLatexToProfile).toHaveBeenCalledWith(mockFiles);
    expect(profile).toEqual(mockProfile);
  });

  it("falls back to first record when job lookup returns null", async () => {
    vi.mocked(getJobById).mockResolvedValue(null);
    vi.mocked(listLatexResumeRecords).mockResolvedValue([mockSummary]);
    vi.mocked(getLatexResumeRecord).mockResolvedValue(mockRecord);

    const profile = await getProfile(false, "job-1");

    expect(getLatexResumeRecord).toHaveBeenCalledWith("rec-1");
    expect(profile).toEqual(mockProfile);
  });
});
