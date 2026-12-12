import { beforeEach, describe, expect, it, vi } from "vitest";
import { generatePdf } from "./pdf";

// ─── Hoisted setup ────────────────────────────────────────────────────────────

const { mockCompileLatex, mockInjectAllTailoredContent, mockRecord } = vi.hoisted(() => ({
  mockCompileLatex: vi.fn().mockResolvedValue(undefined),
  mockInjectAllTailoredContent: vi.fn().mockImplementation((files: unknown) => files),
  mockRecord: {
    resumeId: "resume-1",
    name: "Skills Resume",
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
  getJobById: vi.fn().mockResolvedValue({ id: "job-skills-1", tracerLinksEnabled: false }),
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
  injectAllTailoredContent: (...args: unknown[]) =>
    mockInjectAllTailoredContent(...args),
}));

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("PDF Service Skills Validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCompileLatex.mockResolvedValue(undefined);
    mockInjectAllTailoredContent.mockImplementation((files: unknown) => files);
  });

  it("injects tailored skills into LaTeX files", async () => {
    const tailoredContent = {
      skills: [{ name: "TypeScript", keywords: ["React", "Node.js"] }],
    };

    const result = await generatePdf("job-skills-1", tailoredContent, "Job Desc");

    expect(result.success).toBe(true);
    expect(mockInjectAllTailoredContent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ skills: tailoredContent.skills }),
    );
  });

  it("succeeds with empty tailored content", async () => {
    const result = await generatePdf("job-no-tailor", {}, "Job Desc");

    expect(result.success).toBe(true);
    expect(mockCompileLatex).toHaveBeenCalledOnce();
  });

  it("passes experience content to LaTeX injection", async () => {
    const tailoredContent = {
      experience: [{ company: "Acme", position: "Engineer", summary: "Built X" }],
    };

    const result = await generatePdf("job-experience", tailoredContent, "Job Desc");

    expect(result.success).toBe(true);
    expect(mockInjectAllTailoredContent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ experience: tailoredContent.experience }),
    );
  });

  it("uses the best matching latex resume record", async () => {
    const { getLatexResumeRecord } = await import("@server/repositories/latex-resumes");

    const result = await generatePdf("job-cuid2-test", {}, "Job Desc");

    expect(result.success).toBe(true);
    expect(getLatexResumeRecord).toHaveBeenCalledWith("resume-1");
  });

  it("returns failure when the LaTeX record cannot be loaded", async () => {
    const { getLatexResumeRecord } = await import("@server/repositories/latex-resumes");
    vi.mocked(getLatexResumeRecord).mockResolvedValueOnce(null);

    const result = await generatePdf("job-no-record", {}, "Job Desc");

    expect(result.success).toBe(false);
  });
});
