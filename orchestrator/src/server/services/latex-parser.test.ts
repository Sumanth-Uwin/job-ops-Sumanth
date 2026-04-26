import { describe, expect, it } from "vitest";
import { injectTailoredExperienceIntoLatex, parseLatexToProfile } from "./latex-parser";
import type { LatexResumeFile } from "@shared/types";

// Sample work_experience.tex content matching Sumanth's actual format
const SAMPLE_WORK_EXPERIENCE_TEX = `\\vspace{-1.4em}
\\section*{WORK EXPERIENCE}

\\noindent
\\begin{minipage}[t]{0.6\\textwidth}
\\textbf{Application Analyst Intern} \\\\
\\textit{Kinaxis}
\\end{minipage}%
\\hfill%
\\begin{minipage}[t]{0.4\\textwidth}
\\raggedleft
\\textbf{September 2025 - Present} \\\\
\\textit{Ontario}
\\end{minipage}

\\begin{itemize}[noitemsep]
    \\item Designed and deployed scalable REST APIs, increasing backend API throughput by 42\\% under peak load conditions.
    \\item Scaled event ingestion to 1M+ daily transactions using Kafka streaming & consumer groups.
    \\item Automated CI/CD pipelines, reducing release cycles by 35\\%.
\\end{itemize}

\\noindent
\\begin{minipage}[t]{0.6\\textwidth}
\\textbf{Application Developer} \\\\
\\textit{Sterling Information Technologies}
\\end{minipage}%
\\hfill%
\\begin{minipage}[t]{0.4\\textwidth}
\\raggedleft
\\textbf{April 2025 - August 2025} \\\\
\\textit{Ontario}
\\end{minipage}

\\begin{itemize}[noitemsep]
    \\item Programmed multi-page Next.js platform, achieving 30\\% faster UI load.
    \\item Built backend workflows with Stripe, improving enrollment processing by 28\\%.
\\end{itemize}
`;

const makeFiles = (content: string): LatexResumeFile[] => [
  { path: "work_experience.tex", content },
];

describe("latex-parser round-trip", () => {
  describe("parseLatexToProfile", () => {
    it("decodes \\% to % so AI sees real percentages", () => {
      const profile = parseLatexToProfile(makeFiles(SAMPLE_WORK_EXPERIENCE_TEX));
      const kinaxis = profile.sections?.experience?.items?.find(
        (e) => e.company === "Kinaxis",
      );
      expect(kinaxis).toBeDefined();
      // unescapeLatex must have converted \% → %
      expect(kinaxis!.summary).toContain("42%");
      expect(kinaxis!.summary).toContain("1M+");
      expect(kinaxis!.summary).toContain("35%");
    });

    it("strips LaTeX itemize markup from bullets", () => {
      const profile = parseLatexToProfile(makeFiles(SAMPLE_WORK_EXPERIENCE_TEX));
      const kinaxis = profile.sections?.experience?.items?.find(
        (e) => e.company === "Kinaxis",
      );
      // Should not contain raw LaTeX commands
      expect(kinaxis!.summary).not.toContain("\\item");
      expect(kinaxis!.summary).not.toContain("\\%");
    });
  });

  describe("injectTailoredExperienceIntoLatex", () => {
    it("re-escapes % back to \\% so the PDF does not silently drop text", () => {
      const tailored = [
        {
          company: "Kinaxis",
          position: "Application Analyst Intern",
          summary:
            "- Increased API throughput by 42% under peak load.\n- Scaled Kafka event ingestion to 1M+ daily transactions.",
        },
      ];

      const result = injectTailoredExperienceIntoLatex(
        makeFiles(SAMPLE_WORK_EXPERIENCE_TEX),
        tailored as any,
      );

      const injectedContent = result.find((f) => f.path === "work_experience.tex")!.content;

      // Critical: % must be escaped as \% in the .tex file
      expect(injectedContent).toContain("42\\%");
      // Must NOT have a bare % which LaTeX treats as a comment
      expect(injectedContent).not.toMatch(/42%[^\\]/);
    });

    it("preserves all other text in the file when injecting", () => {
      const tailored = [
        {
          company: "Kinaxis",
          position: "Application Analyst Intern",
          summary: "- New bullet with 42% improvement.",
        },
      ];

      const result = injectTailoredExperienceIntoLatex(
        makeFiles(SAMPLE_WORK_EXPERIENCE_TEX),
        tailored as any,
      );

      const injectedContent = result.find((f) => f.path === "work_experience.tex")!.content;

      // Sterling block must still be there, untouched
      expect(injectedContent).toContain("Sterling Information Technologies");
      expect(injectedContent).toContain("30\\%");
    });

    it("escapes & in AI-generated text to \\& for LaTeX", () => {
      const tailored = [
        {
          company: "Kinaxis",
          position: "Application Analyst Intern",
          summary: "- Built REST APIs & microservices for supply chain.",
        },
      ];

      const result = injectTailoredExperienceIntoLatex(
        makeFiles(SAMPLE_WORK_EXPERIENCE_TEX),
        tailored as any,
      );

      const injectedContent = result.find((f) => f.path === "work_experience.tex")!.content;
      expect(injectedContent).toContain("\\&");
    });

    it("handles JSON string input for tailoredExperience", () => {
      const tailored = JSON.stringify([
        {
          company: "Kinaxis",
          position: "Application Analyst Intern",
          summary: "- Improved throughput by 42%.",
        },
      ]);

      const result = injectTailoredExperienceIntoLatex(
        makeFiles(SAMPLE_WORK_EXPERIENCE_TEX),
        tailored as any,
      );

      const injectedContent = result.find((f) => f.path === "work_experience.tex")!.content;
      expect(injectedContent).toContain("42\\%");
    });
  });
});
