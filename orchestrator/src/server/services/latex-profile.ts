import { randomUUID } from "node:crypto";
import type { ResumeProfile } from "@shared/types";

const SECTION_PATTERNS: Array<{ key: string; aliases: string[] }> = [
  { key: "summary", aliases: ["summary", "profile", "objective", "about"] },
  { key: "skills", aliases: ["skills", "technical skills", "technologies"] },
  { key: "experience", aliases: ["experience", "work experience", "employment"] },
  { key: "projects", aliases: ["projects", "selected projects"] },
  { key: "education", aliases: ["education", "academic background"] },
];

function cleanLatexText(input: string): string {
  return input
    .replace(/%.*$/gm, "")
    .replace(/\\textbf\{([^}]*)\}/g, "$1")
    .replace(/\\textit\{([^}]*)\}/g, "$1")
    .replace(/\\emph\{([^}]*)\}/g, "$1")
    .replace(/\\href\{[^}]*\}\{([^}]*)\}/g, "$1")
    .replace(/\\(?:subsection|subsubsection)\*?\{([^}]*)\}/g, "$1\n")
    .replace(/\\item\b/g, "\n- ")
    .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?(?:\{([^}]*)\})?/g, "$1")
    .replace(/[{}]/g, "")
    .replace(/&/g, " ")
    .replace(/\s+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitSections(latex: string): Map<string, string> {
  const sectionRegex = /\\section\*?\{([^}]*)\}/g;
  const matches = Array.from(latex.matchAll(sectionRegex));
  const sections = new Map<string, string>();

  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    const next = matches[index + 1];
    const title = match[1]?.trim().toLowerCase() ?? "";
    const start = (match.index ?? 0) + match[0].length;
    const end = next?.index ?? latex.length;
    const body = latex.slice(start, end).trim();
    if (!title || !body) continue;
    sections.set(title, body);
  }

  return sections;
}

function findSectionBody(
  sections: Map<string, string>,
  aliases: string[],
): string | null {
  for (const alias of aliases) {
    const exact = sections.get(alias);
    if (exact) return exact;
  }

  for (const [key, value] of sections) {
    if (aliases.some((alias) => key.includes(alias))) {
      return value;
    }
  }

  return null;
}

function extractSummary(body: string | null): string | undefined {
  if (!body) return undefined;
  const cleaned = cleanLatexText(body).replace(/^- /gm, "").trim();
  return cleaned || undefined;
}

function toBulletLines(body: string | null): string[] {
  if (!body) return [];
  return cleanLatexText(body)
    .split(/\n+/)
    .map((line) => line.replace(/^- /, "").trim())
    .filter(Boolean);
}

function extractSkills(body: string | null): NonNullable<
  ResumeProfile["sections"]
>["skills"] {
  const lines = toBulletLines(body);
  const items = lines.map((line) => ({
    id: randomUUID(),
    name: line.split(/[:,-]/)[0]?.trim() || line,
    description: line,
    level: 3,
    keywords: line
      .split(/[:,]/)
      .slice(1)
      .flatMap((chunk) => chunk.split(/[,/]/))
      .map((value) => value.trim())
      .filter(Boolean),
    visible: true,
  }));

  return {
    id: "skills",
    visible: items.length > 0,
    name: "Skills",
    items,
  };
}

function extractStructuredItems(
  body: string | null,
  kind: "experience" | "projects" | "education",
):
  | NonNullable<ResumeProfile["sections"]>["experience"]
  | NonNullable<ResumeProfile["sections"]>["projects"]
  | ResumeProfile["sections"] {
  if (!body) {
    if (kind === "experience") {
      return { id: "experience", visible: false, name: "Experience", items: [] };
    }
    if (kind === "projects") {
      return { id: "projects", visible: false, name: "Projects", items: [] };
    }
    return {
      education: {
        id: "education",
        visible: false,
        name: "Education",
        items: [],
      },
    };
  }

  const blocks = cleanLatexText(body)
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);

  if (kind === "experience") {
    return {
      id: "experience",
      visible: blocks.length > 0,
      name: "Experience",
      items: blocks.map((block) => {
        const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
        return {
          id: randomUUID(),
          company: lines[0] ?? "Unknown Company",
          position: lines[1] ?? lines[0] ?? "Unknown Role",
          location: "",
          date: lines[2] ?? "",
          summary: lines.slice(3).join("\n") || block,
          visible: true,
        };
      }),
    };
  }

  if (kind === "projects") {
    return {
      id: "projects",
      visible: blocks.length > 0,
      name: "Projects",
      items: blocks.map((block) => {
        const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
        return {
          id: randomUUID(),
          name: lines[0] ?? "Untitled Project",
          description: lines[1] ?? "",
          date: lines[2] ?? "",
          summary: lines.slice(3).join("\n") || block,
          visible: true,
          keywords: [],
        };
      }),
    };
  }

  return {
    education: {
      id: "education",
      visible: blocks.length > 0,
      name: "Education",
      items: blocks.map((block) => {
        const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
        return {
          id: randomUUID(),
          institution: lines[0] ?? "Unknown Institution",
          area: lines[1] ?? "",
          studyType: "",
          score: "",
          date: lines[2] ?? "",
          summary: lines.slice(3).join("\n") || "",
          visible: true,
        };
      }),
    },
  };
}

export function parseLatexProfile(latex: string): ResumeProfile {
  const sections = splitSections(latex);
  const getBody = (key: string) =>
    findSectionBody(
      sections,
      SECTION_PATTERNS.find((section) => section.key === key)?.aliases ?? [],
    );

  const summary = extractSummary(getBody("summary"));
  const skills = extractSkills(getBody("skills"));
  const experience = extractStructuredItems(
    getBody("experience"),
    "experience",
  ) as NonNullable<ResumeProfile["sections"]>["experience"];
  const projects = extractStructuredItems(
    getBody("projects"),
    "projects",
  ) as NonNullable<ResumeProfile["sections"]>["projects"];
  const educationWrapper = extractStructuredItems(
    getBody("education"),
    "education",
  ) as ResumeProfile["sections"];

  return {
    basics: {
      summary,
    },
    sections: {
      ...(summary
        ? {
            summary: {
              id: "summary",
              visible: true,
              name: "Summary",
              content: summary,
            },
          }
        : {}),
      skills,
      experience,
      projects,
      ...(educationWrapper ?? {}),
    },
  };
}
