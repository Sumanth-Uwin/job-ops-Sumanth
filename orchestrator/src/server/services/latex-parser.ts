import type { LatexResumeFile, ResumeProfile } from "@shared/types";

type TailoredExperienceItem = {
  company?: string;
  position?: string;
  summary?: string;
};

type TailoredExperienceInput = TailoredExperienceItem[] | string | null | undefined;

/**
 * Decodes LaTeX escape sequences into plain readable text.
 * This is used when passing content to the AI so it sees real text, not LaTeX markup.
 */
function unescapeLatex(text: string): string {
  return text
    // Percent (most common - metrics like 42%)
    .replace(/\\%/g, "%")
    // Ampersand
    .replace(/\\&/g, "&")
    // Dollar sign
    .replace(/\\\$/g, "$")
    // Hash
    .replace(/\\#/g, "#")
    // Tilde (non-breaking space)
    .replace(/\\ /g, " ")
    // Text formatting commands - just remove them and keep content
    .replace(/\\textbf\{([^}]*)\}/g, "$1")
    .replace(/\\textit\{([^}]*)\}/g, "$1")
    .replace(/\\emph\{([^}]*)\}/g, "$1")
    .replace(/\\underline\{([^}]*)\}/g, "$1")
    // LaTeX special characters
    .replace(/\\,/g, " ")
    .replace(/\\;/g, " ")
    .replace(/~/g, " ")
    // Strip remaining backslash-word commands
    .replace(/\\[a-zA-Z]+\s*/g, "")
    // Clean up double spaces
    .replace(/  +/g, " ")
    .trim();
}

/**
 * Parses a \\begin{itemize} block content into clean bullet strings.
 * Each \\item becomes a separate bullet string.
 */
function parseItemize(rawItemize: string): string[] {
  // Split on \item — each chunk is one bullet
  return rawItemize
    .split(/\\item\s*/)
    .map((chunk) => unescapeLatex(chunk.replace(/\[.*?\]/g, "").trim()))
    .filter((b) => b.length > 5); // discard empty/tiny fragments
}

export function parseLatexToProfile(files: LatexResumeFile[]): ResumeProfile {
  const profile: ResumeProfile = {
    basics: { name: "Uploaded Resume" },
    sections: {
      experience: { items: [] },
      skills: { items: [] },
      projects: { items: [] },
    },
  };

  // Parse header for name/headline
  const headerFile = files.find((f) => f.path.includes("header.tex"));
  if (headerFile?.content) {
    const nameMatch = headerFile.content.match(/\\textbf\{\\LARGE\s+([^}]+)\}/);
    if (nameMatch) profile.basics!.name = nameMatch[1].trim();
    const headlineMatch = headerFile.content.match(/\\textbf\{([A-Z][^}]{10,})\}/);
    if (headlineMatch) profile.basics!.label = headlineMatch[1].trim();
  }

  // Parse work experience
  const experienceFile = files.find((f) => f.path.includes("work_experience.tex"));
  if (experienceFile?.content) {
    const text = experienceFile.content;
    // Match each job block: title, company, then itemize content
    const blockRegex =
      /\\begin\{minipage\}[^]*?\\textbf\{([^}]+)\}\s*\\\\\s*\\textit\{([^}]+)\}[^]*?\\begin\{itemize\}[^\n]*\n([^]*?)\\end\{itemize\}/g;
    let match;
    while ((match = blockRegex.exec(text)) !== null) {
      const bullets = parseItemize(match[3]);
      profile.sections!.experience!.items!.push({
        id: Math.random().toString(36).slice(2),
        position: unescapeLatex(match[1].trim()),
        company: unescapeLatex(match[2].trim()),
        location: "",
        // summary is a newline-delimited list of bullets with their metrics intact
        summary: bullets.map((b) => `- ${b}`).join("\n"),
        visible: true,
        date: "",
      });
    }
  }

  return profile;
}

export function injectTailoredExperienceIntoLatex(
  files: LatexResumeFile[],
  tailoredExperience: TailoredExperienceInput,
): LatexResumeFile[] {
  if (!tailoredExperience) return files;

  const parsed = Array.isArray(tailoredExperience)
    ? tailoredExperience
    : typeof tailoredExperience === "string"
      ? (JSON.parse(tailoredExperience) as any[])
      : null;

  if (!Array.isArray(parsed) || parsed.length === 0) return files;

  return files.map((file) => {
    if (!file.path.includes("work_experience.tex") || !file.content) {
      return file;
    }

    let updatedContent = file.content;

    // For each tailored experience, find its block and replace the itemize content
    for (const te of parsed) {
      if (!te.company || !te.position || !te.summary) continue;

      const companyStr = te.company.trim();
      const positionStr = te.position.trim();

      // Escape for regex matching
      const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

      // Find the specific block
      const blockPattern = new RegExp(
        `(\\\\begin\\{minipage\\}[^]*?\\\\textbf\\{\\s*${escapeRegExp(positionStr)}\\s*\\}\\s*\\\\\\\\\\s*\\\\textit\\{\\s*${escapeRegExp(companyStr)}\\s*\\}[^]*?\\\\begin\\{itemize\\}[^\\n]*\\n)([^]*?)(\\\\end\\{itemize\\})`,
        "g",
      );

      // Convert summary bullets to \item format, re-escaping plain text → LaTeX
      const bullets = te.summary.split(/\n/);
      const latexBullets =
        bullets
          .filter((b: string) => b.trim().length > 0)
          .map((b: string) => `    \\item ${reescapeForLatex(b.replace(/^- /, "").trim())}`)
          .join("\n") + "\n";

      updatedContent = updatedContent.replace(blockPattern, `$1${latexBullets}$3`);
    }

    return { ...file, content: updatedContent };
  });
}

/**
 * Re-escapes plain text (as returned by the AI) into LaTeX-safe characters.
 *
 * Flow: LaTeX source → unescapeLatex (to plain text for AI) → AI rewrites → reescapeForLatex → back into .tex
 *
 * Critical: % is the LaTeX comment character. Without \%, everything after
 * "42%" on the line is silently dropped, producing "by 42" in the PDF.
 */
function reescapeForLatex(text: string): string {
  return (
    text
      // Must come before other replacements that emit backslashes
      .replace(/\\/g, "\\textbackslash{}")
      // LaTeX comment character — most critical: 42% → 42\%
      .replace(/%/g, "\\%")
      // Ampersand (table separator)
      .replace(/&/g, "\\&")
      // Dollar sign (math mode trigger)
      .replace(/\$/g, "\\$")
      // Hash (parameter character)
      .replace(/#/g, "\\#")
      // Underscore (subscript trigger)
      .replace(/_/g, "\\_")
      // Caret (superscript trigger)
      .replace(/\^/g, "\\^{}")
      // Tilde (non-breaking space)
      .replace(/~/g, "\\~{}")
      // Left/right curly braces
      .replace(/\{/g, "\\{")
      .replace(/\}/g, "\\}")
  );
}

/**
 * Injects the tailored headline into header.tex.
 *
 * Replaces the line:
 *   \textbf{FULL STACK DEVELOPER - ...}
 * with the new tailored title from Claude.
 */
export function injectTailoredHeadlineIntoLatex(
  files: LatexResumeFile[],
  headline: string,
): LatexResumeFile[] {
  if (!headline?.trim()) return files;

  return files.map((file) => {
    if (!file.path.includes("header.tex") || !file.content) return file;

    // Replace the headline \textbf{...} line — it's the one after \textbf{\LARGE NAME}
    // Pattern: \textbf{SOME CAPS TEXT - more text}
    const updated = file.content.replace(
      /(\\textbf\{\\LARGE[^}]+\}\s*\\\\[^\\]*)\\textbf\{[^}]+\}/,
      `$1\\textbf{${reescapeForLatex(headline.trim())}}`,
    );

    return { ...file, content: updated };
  });
}

/**
 * Injects tailored skills into skills.tex.
 *
 * Replaces the entire \begin{itemize}...\end{itemize} block
 * with one \item per skill category, preserving \textbf{Category}: keywords format.
 */
export function injectTailoredSkillsIntoLatex(
  files: LatexResumeFile[],
  skills: Array<{ name: string; keywords: string[] }>,
): LatexResumeFile[] {
  if (!Array.isArray(skills) || skills.length === 0) return files;

  return files.map((file) => {
    if (!file.path.includes("skills.tex") || !file.content) return file;

    const items = skills
      .filter((s) => s.name && Array.isArray(s.keywords) && s.keywords.length > 0)
      .map((s) => {
        const name = reescapeForLatex(s.name.trim());
        const kws = s.keywords.map((k) => reescapeForLatex(k.trim())).join(", ");
        return `  \\item \\textbf{${name}}: ${kws}.`;
      })
      .join("\n\n");

    const updated = file.content.replace(
      /\\begin\{itemize\}[^\n]*\n[\s\S]*?\\end\{itemize\}/,
      `\\begin{itemize}[noitemsep]\n${items}\n\\end{itemize}`,
    );

    return { ...file, content: updated };
  });
}

/**
 * Master injector — applies all four tailored sections in sequence.
 * Call this instead of injectTailoredExperienceIntoLatex directly.
 */
export function injectAllTailoredContent(
  files: LatexResumeFile[],
  tailoredContent: {
    headline?: string | null;
    skills?: Array<{ name: string; keywords: string[] }> | null;
    experience?: TailoredExperienceInput;
  },
): LatexResumeFile[] {
  let result = files;

  if (tailoredContent.headline) {
    result = injectTailoredHeadlineIntoLatex(result, tailoredContent.headline);
  }

  if (Array.isArray(tailoredContent.skills) && tailoredContent.skills.length > 0) {
    result = injectTailoredSkillsIntoLatex(result, tailoredContent.skills);
  }

  if (tailoredContent.experience) {
    result = injectTailoredExperienceIntoLatex(result, tailoredContent.experience);
  }

  return result;
}
