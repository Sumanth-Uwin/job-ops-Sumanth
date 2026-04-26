// Quick regex debug — test if inject pattern matches actual work_experience.tex block
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tex = readFileSync(
  join(__dirname, "..", "..", "data", "stored-resume", "work_experience.tex"),
  "utf8"
);

const positionStr = "Application Analyst Intern";
const companyStr = "Kinaxis";

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// This is the exact pattern from injectTailoredExperienceIntoLatex
const blockPattern = new RegExp(
  `(\\\\begin\\{minipage\\}[^]*?\\\\textbf\\{\\s*${escapeRegExp(positionStr)}\\s*\\}\\s*\\\\\\\\\\s*\\\\textit\\{\\s*${escapeRegExp(companyStr)}\\s*\\}[^]*?\\\\begin\\{itemize\\}[^\\n]*\\n)([^]*?)(\\\\end\\{itemize\\})`,
  "g",
);

const m = blockPattern.exec(tex);
console.log("Match found:", !!m);
if (m) {
  console.log("Group 1 length:", m[1].length);
  console.log("Group 2 (existing bullets):", m[2].trim());
  console.log("Group 3:", m[3]);
} else {
  console.log("\nFailed to match. Checking pattern components:");
  // Does \begin{minipage} exist?
  console.log("Has minipage:", tex.includes("\\begin{minipage}"));
  // Does the position appear?
  console.log("Has position:", tex.includes(positionStr));
  // Does the company appear?
  console.log("Has company:", tex.includes(companyStr));
  // Show first 200 chars of the block
  const idx = tex.indexOf(positionStr);
  console.log("Context around position:", JSON.stringify(tex.slice(Math.max(0, idx - 50), idx + 100)));
}
