import { beforeEach, describe, expect, it, vi } from "vitest";
import { generatePdf } from "./pdf";

// ─── Hoisted setup ────────────────────────────────────────────────────────────

const { mockCompileLatex, mockJob, mockRecord } = vi.hoisted(() => ({
  mockCompileLatex: vi.fn().mockResolvedValue(undefined),
  mockJob: {
    id: "job-1",
    tracerLinksEnabled: false,
  },
  mockRecord: {
    resumeId: "resume-1",
    name: "My Resume",
    entryFile: "main.tex",
    files: [
      { path: "main.tex", content: "\\begin{document}\\end{document}" },
      { path: "work_experience.tex", content: "\\item placeholder" },
    ],
  },
}));

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock("./resume-renderer/latex", () => ({
  compileLatexProjectToPdf: (...args: unknown[]) => mockCompileLatex(...args),
}));

vi.mock("@server/repositories/jobs", () => ({
  getJobById: vi.fn().mockResolvedValue(mockJob),
}));

vi.mock("./resume-recommendation", () => ({
  listResumeMatchesForJob: vi.fn().mockResolvedValue([
    { resumeId: "resume-1", score: 0.9 },
  ]),
}));

vi.mock("@server/repositories/latex-resumes", () => ({
  getLatexResumeRecord: vi.fn().mockResolvedValue(mockRecord),
}));

vi.mock("./latex-parser", () => ({
  injectAllTailoredContent: vi.fn().mockImplementation((files: unknown) => files),
}));

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("PDF Service Tailoring Logic", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCompileLatex.mockResolvedValue(undefined);
  });

  it("compiles LaTeX resume for a valid job and resume match", async () => {
    const result = await generatePdf(
      "job-1",
      { headline: "Senior Engineer", skills: [], experience: [] },
      "Job description",
    );

    expect(result.success).toBe(true);
    expect(result.pdfPath).toContain("resume_job-1.pdf");
    expect(mockCompileLatex).toHaveBeenCalledOnce();
    expect(mockCompileLatex).toHaveBeenCalledWith(
      expect.objectContaining({ entryFile: "main.tex", jobId: "job-1" }),
    );
  });

  it("returns failure when job is not found", async () => {
    const { getJobById } = await import("@server/repositories/jobs");
    vi.mocked(getJobById).mockResolvedValueOnce(null);

    const result = await generatePdf("missing-job", {}, "desc");

    expect(result.success).toBe(false);
    expect(result.error).toContain("Job not found");
  });

  it("returns failure when no resume match is found", async () => {
    const { listResumeMatchesForJob } = await import("./resume-recommendation");
    vi.mocked(listResumeMatchesForJob).mockResolvedValueOnce([]);

    const result = await generatePdf("job-1", {}, "desc");

    expect(result.success).toBe(false);
    expect(result.error).toContain("resume");
  });

  it("returns failure when LaTeX compilation fails", async () => {
    mockCompileLatex.mockRejectedValueOnce(new Error("tectonic not found"));

    const result = await generatePdf("job-1", {}, "desc");

    expect(result.success).toBe(false);
    expect(result.error).toContain("tectonic not found");
  });
});
