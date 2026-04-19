import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { logger } from "@infra/logger";
import type { LatexProfileDocument, ResumeProfile } from "@shared/types";
import { getDataDir } from "@server/config/dataDir";

const PROFILE_DIR = join(getDataDir(), "profile");
const LATEX_PROFILE_PATH = join(PROFILE_DIR, "latex-profile.json");

let cachedLatexProfile: LatexProfileDocument | null = null;

export async function getStoredLatexProfile(): Promise<LatexProfileDocument | null> {
  if (cachedLatexProfile) return cachedLatexProfile;

  try {
    const raw = await readFile(LATEX_PROFILE_PATH, "utf8");
    const parsed = JSON.parse(raw) as LatexProfileDocument;
    cachedLatexProfile = parsed;
    return parsed;
  } catch {
    return null;
  }
}

export async function saveLatexProfileDocument(input: {
  latex: string;
  profile: ResumeProfile;
}): Promise<LatexProfileDocument> {
  await mkdir(PROFILE_DIR, { recursive: true });

  const document: LatexProfileDocument = {
    latex: input.latex,
    profile: input.profile,
    updatedAt: new Date().toISOString(),
  };

  await writeFile(LATEX_PROFILE_PATH, JSON.stringify(document, null, 2), "utf8");
  cachedLatexProfile = document;

  logger.info("Saved local LaTeX profile document", {
    path: LATEX_PROFILE_PATH,
    updatedAt: document.updatedAt,
  });

  return document;
}

export function clearStoredLatexProfileCache(): void {
  cachedLatexProfile = null;
}
