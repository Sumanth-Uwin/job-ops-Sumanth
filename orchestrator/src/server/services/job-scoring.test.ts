import { createJob } from "@shared/testing/factories";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@server/repositories/settings", () => ({
  getSetting: vi.fn().mockResolvedValue("canada"),
}));

vi.mock("./visa-sponsors", () => ({
  searchSponsors: vi.fn().mockResolvedValue([]),
  calculateSponsorMatchSummary: vi.fn().mockReturnValue({
    sponsorMatchScore: 0,
    sponsorMatchNames: null,
  }),
}));

const resumeRecord = {
  id: "resume-1",
  name: "Backend Resume",
  files: [{ path: "skills.tex", content: "TypeScript PostgreSQL Docker" }],
};

vi.mock("@server/repositories/latex-resumes", () => ({
  listLatexResumeRecords: vi.fn(async () => [
    {
      id: "resume-1",
      name: "Backend Resume",
      entryFile: "main.tex",
      fileCount: 1,
      pdfUrl: null,
      compileError: null,
    },
  ]),
  getLatexResumeRecord: vi.fn(async () => resumeRecord),
}));

vi.mock("./resume-match-ai", () => ({
  scoreResumeMatchWithAi: vi.fn(async () => ({ score: 99, reason: "AI" })),
}));

describe("resolveJobScoringEnhancements", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const job = () =>
    createJob({
      id: "job-1",
      title: "Backend Engineer",
      jobDescription: "TypeScript and PostgreSQL in Docker",
      resumeMatches: undefined,
    });

  it("makes no LLM resume-match calls when useAi is false", async () => {
    const { resolveJobScoringEnhancements } = await import("./job-scoring");
    const { scoreResumeMatchWithAi } = await import("./resume-match-ai");

    const result = await resolveJobScoringEnhancements(job(), { useAi: false });

    expect(scoreResumeMatchWithAi).not.toHaveBeenCalled();
    expect(result.recommendedResumeId).toBe("resume-1");
    expect(result.recommendedResumeScore).not.toBe(99);
  });

  it("uses AI resume matching by default", async () => {
    const { resolveJobScoringEnhancements } = await import("./job-scoring");
    const { scoreResumeMatchWithAi } = await import("./resume-match-ai");

    const result = await resolveJobScoringEnhancements(job());

    expect(scoreResumeMatchWithAi).toHaveBeenCalledTimes(1);
    expect(result.recommendedResumeScore).toBe(99);
  });
});
