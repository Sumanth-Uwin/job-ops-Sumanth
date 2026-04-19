import { describe, expect, it } from "vitest";
import { parseLatexProfile } from "./latex-profile";

describe("parseLatexProfile", () => {
  it("extracts summary when present", () => {
    const profile = parseLatexProfile(String.raw`
\section{Summary}
Backend engineer focused on APIs and distributed systems.

\section{Skills}
\item TypeScript
\item Node.js
`);

    expect(profile.basics?.summary).toContain("Backend engineer");
    expect(profile.sections?.skills?.items).toHaveLength(2);
  });

  it("keeps summary optional while extracting core sections", () => {
    const profile = parseLatexProfile(String.raw`
\section{Skills}
\item TypeScript
\item React

\section{Experience}
ACME Corp
Senior Engineer
2022-2025
Built internal platforms

\section{Projects}
Job Ops
Automation system
2025
Built a job pipeline

\section{Education}
University of Toronto
Computer Science
2020
`);

    expect(profile.basics?.summary).toBeUndefined();
    expect(profile.sections?.skills?.items?.[0]?.name).toBe("TypeScript");
    expect(profile.sections?.experience?.items?.[0]?.company).toBe("ACME Corp");
    expect(profile.sections?.projects?.items?.[0]?.name).toBe("Job Ops");
    const educationSection = profile.sections?.education as
      | { items?: Array<{ institution?: string }> }
      | undefined;
    expect(educationSection?.items?.[0]?.institution).toBe(
      "University of Toronto",
    );
  });
});
