/**
 * Direct Claude tailoring test.
 * Run from repo root:
 *   node --import tsx/esm orchestrator/scripts/test-tailor.ts
 * OR (if tsx not available):
 *   npm --workspace orchestrator run tsx orchestrator/scripts/test-tailor.ts
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

const __dirname = dirname(fileURLToPath(import.meta.url));
// repo root is two levels up from orchestrator/scripts/
const REPO_ROOT = join(__dirname, "..", "..");

// Load .env from repo root
config({ path: join(REPO_ROOT, ".env") });

// ─── Read LLM settings from DB (same as server) ───────────────────────────────
// The server stores LLM_API_KEY and LLM_PROVIDER in the SQLite DB via UI settings.
// We read it the same way here so this script uses identical config to the server.
import { getSetting } from "../src/server/repositories/settings";

async function applyLlmSettingsFromDb() {
  const [apiKey, provider] = await Promise.all([
    getSetting("llmApiKey"),
    getSetting("llmProvider"),
  ]);
  if (apiKey && !process.env.LLM_API_KEY) {
    process.env.LLM_API_KEY = apiKey;
    console.log(`[config] Using LLM API key from DB settings`);
  }
  if (provider && !process.env.LLM_PROVIDER) {
    process.env.LLM_PROVIDER = provider;
    console.log(`[config] Using LLM provider from DB settings: ${provider}`);
  }
}

// ─── Import the actual services ───────────────────────────────────────────────
// NOTE: run this from the orchestrator directory so path aliases resolve
import { parseLatexToProfile } from "../src/server/services/latex-parser";
import { generateTailoring } from "../src/server/services/summary";

// ─── 1. Load your LaTeX resume files ─────────────────────────────────────────
const RESUME_DIR = join(REPO_ROOT, "data", "stored-resume");

function loadResumeFiles() {
  try {
    const files = readdirSync(RESUME_DIR);
    return files
      .filter((f) => f.endsWith(".tex"))
      .map((f) => ({
        path: f,
        content: readFileSync(join(RESUME_DIR, f), "utf8"),
      }));
  } catch (err) {
    console.error("Could not read resume files from:", RESUME_DIR);
    console.error("Make sure you are running from the repo root.");
    process.exit(1);
  }
}

// ─── 2. The Job Description to test against ──────────────────────────────────
const JOB_DESCRIPTION = `
Our client is seeking a highly motivated Embedded QA Specialist who will perform software and firmware validation cycles across embedded and IoT products/services.

This role includes designing test plans, executing verification procedures, automating test workflows, documenting release artifacts, and supporting New Product Introduction (NPI) activities. The successful candidate will work closely with embedded firmware, hardware, and software teams, following formal company standards, processes, and documentation procedures.

Key Responsibilities:
- Collaborate with engineering teams to understand architecture, requirements, and expected system behavior.
- Design, document, and execute comprehensive test plans, test cases, and validation procedures for embedded systems, firmware, and software.
- Perform functional, regression, performance, and system-level testing across embedded products and IoT platforms.
- Create and maintain SV&V test results, release notes, and test checklists for release management.
- Develop automated test scripts using Python or Bash to streamline validation workflows.
- Identify, log, and track defects; work with developers to validate fixes and ensure timely closure.
- Conduct peer reviews of test cases, test procedures, and validation reports.
- Provide QA support for production, field issues, and troubleshooting activities.
- Prepare and maintain release documentation including Release Notes, Release Checklists, and Software Verification & Validation Test Reports.

Required Skills:
- 3 or more years of hands-on experience in Quality Assurance / Test Automation for embedded systems, firmware, or web applications.
- Strong knowledge of test methodology, verification mechanisms, and structured test case design.
- Solid understanding of Embedded Systems, microcontrollers, and hardware-software interaction.
- Experience with Python/Bash scripting for automating test cycles.
- Ability to use Git for repository management, branching workflows.
- Strong communication, collaboration, and documentation skills.

Education and Experience:
- Diploma/Degree in Electronics Engineering, Computer Engineering, Software Engineering, or equivalent.
- 3+ years of industry experience related to QA, test automation, or embedded system validation.
- Experience using Git for repository maintenance and versioning control.
- Exposure to embedded technologies such as BLE, LoRa, Wi-Fi, LTE (testing or validation experience).
- Understanding of IoT architectures, communication protocols, and device-level workflows.
- Familiarity with hardware interfaces like SPI, I2C, UART, USB, Ethernet.
- Familiarity with TCP/IP protocols such as MQTT/S, HTTP/S, S/FTP etc.

Preferred:
- Experience testing IoT devices, sensor systems, gateways, or cloud-driven platforms.
- Foundational understanding of C Language for reading firmware logic.
- Hands-on experience with oscilloscopes, power analyzers, logic analyzers.
- Understanding of encryption and secure communication principles.
`.trim();

// ─── 3. Run the test ──────────────────────────────────────────────────────────
async function main() {
  // Read LLM API key + provider from DB so script uses same config as the running server
  await applyLlmSettingsFromDb();

  console.log("=== LOADING RESUME FILES ===");
  const files = loadResumeFiles();
  console.log(`Loaded ${files.length} .tex files:`, files.map((f) => f.path));

  console.log("\n=== PARSING PROFILE FROM LATEX ===");
  const profile = parseLatexToProfile(files);
  const expItems = profile.sections?.experience?.items ?? [];
  console.log(`Experience roles found: ${expItems.length}`);
  expItems.forEach((e) => {
    const bulletCount = (e.summary ?? "").split("\n").filter((l) => l.startsWith("-")).length;
    console.log(`  - ${e.position} @ ${e.company}: ${bulletCount} bullets`);
    // Show first bullet to verify % decoding
    const first = (e.summary ?? "").split("\n")[0];
    console.log(`    First bullet: ${first.slice(0, 100)}`);
  });

  console.log("\n=== CALLING CLAUDE (this takes ~30-40 seconds) ===");
  const start = Date.now();
  const result = await generateTailoring(JOB_DESCRIPTION, profile);
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`\nCompleted in ${elapsed}s`);

  if (!result.success) {
    console.error("\n❌ TAILORING FAILED:", result.error);
    process.exit(1);
  }

  const { headline, summary, skills, experience } = result.data!;

  console.log("\n=== TAILORED HEADLINE ===");
  console.log(headline);

  console.log("\n=== TAILORED SUMMARY ===");
  console.log(summary);

  console.log("\n=== TAILORED SKILLS ===");
  skills.forEach((s) => {
    console.log(`  ${s.name}: ${s.keywords.join(", ")}`);
  });

  console.log("\n=== TAILORED EXPERIENCE ===");
  if (!Array.isArray(experience) || experience.length === 0) {
    console.warn("⚠️  No experience returned by Claude!");
  } else {
    experience.forEach((e) => {
      console.log(`\n  ${e.position} @ ${e.company}`);
      const bullets = (e.summary ?? "").split("\n").filter((l) => l.trim().length > 0);
      bullets.forEach((b) => console.log(`    ${b}`));
    });
  }

  console.log("\n=== FULL JSON OUTPUT (for debugging) ===");
  console.log(JSON.stringify(result.data, null, 2));
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
