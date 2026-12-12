// Daily digest: jobs discovered in a recent window, ranked and rendered as
// Markdown with apply links. The same data feeds the UI page and the saved
// Markdown file under <DATA_DIR>/digests/.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getDataDir } from "@server/config/dataDir";
import { db, schema } from "@server/db/index";
import { and, eq, gte } from "drizzle-orm";

const { jobs } = schema;

export interface DigestEntry {
  id: string;
  title: string;
  employer: string;
  location: string | null;
  source: string;
  jobUrl: string;
  applicationLink: string | null;
  datePosted: string | null;
  discoveredAt: string;
  suitabilityScore: number | null;
  isRemote: boolean | null;
}

export interface DigestData {
  generatedAt: string;
  hours: number;
  count: number;
  entries: DigestEntry[];
  markdown: string;
}

// SQLite stores discovered_at as "YYYY-MM-DD HH:MM:SS" in UTC.
export function sqliteTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

// Highest score first, unscored jobs last, then newest first.
export function sortDigestEntries(entries: DigestEntry[]): DigestEntry[] {
  return [...entries].sort((a, b) => {
    const aScore = a.suitabilityScore ?? -1;
    const bScore = b.suitabilityScore ?? -1;
    if (aScore !== bScore) return bScore - aScore;
    return b.discoveredAt.localeCompare(a.discoveredAt);
  });
}

export function renderDigestMarkdown(
  entries: DigestEntry[],
  meta: { generatedAt: string; hours: number },
): string {
  const lines: string[] = [
    `# Job digest`,
    "",
    `Generated ${meta.generatedAt} (UTC). Jobs discovered in the last ${meta.hours} hours: ${entries.length}.`,
    "",
  ];

  if (entries.length === 0) {
    lines.push("No new jobs in this window.", "");
    return lines.join("\n");
  }

  for (const [index, entry] of sortDigestEntries(entries).entries()) {
    const score =
      entry.suitabilityScore === null
        ? "not scored"
        : `score ${Math.round(entry.suitabilityScore)}`;
    const where = entry.location ? ` | ${entry.location}` : "";
    const remote = entry.isRemote ? " | remote" : "";
    lines.push(
      `## ${index + 1}. ${entry.title}`,
      `${entry.employer}${where}${remote} | ${entry.source} | ${score}`,
      `Apply: ${entry.applicationLink ?? entry.jobUrl}`,
      `Posting: ${entry.jobUrl}`,
      "",
    );
  }
  return lines.join("\n");
}

export async function getDigestEntries(
  sinceIso: string,
): Promise<DigestEntry[]> {
  const rows = await db
    .select({
      id: jobs.id,
      title: jobs.title,
      employer: jobs.employer,
      location: jobs.location,
      source: jobs.source,
      jobUrl: jobs.jobUrl,
      applicationLink: jobs.applicationLink,
      datePosted: jobs.datePosted,
      discoveredAt: jobs.discoveredAt,
      suitabilityScore: jobs.suitabilityScore,
      isRemote: jobs.isRemote,
    })
    .from(jobs)
    .where(
      and(eq(jobs.status, "discovered"), gte(jobs.discoveredAt, sinceIso)),
    );
  return rows;
}

export async function buildDailyDigest(hours: number): Promise<DigestData> {
  const now = new Date();
  const since = new Date(now.getTime() - hours * 60 * 60 * 1000);
  const entries = sortDigestEntries(
    await getDigestEntries(sqliteTimestamp(since)),
  );
  const generatedAt = now.toISOString();
  return {
    generatedAt,
    hours,
    count: entries.length,
    entries,
    markdown: renderDigestMarkdown(entries, { generatedAt, hours }),
  };
}

export async function saveDailyDigest(
  hours: number,
): Promise<{ path: string; count: number }> {
  const digest = await buildDailyDigest(hours);
  const dir = join(getDataDir(), "digests");
  await mkdir(dir, { recursive: true });
  const day = digest.generatedAt.slice(0, 10);
  const path = join(dir, `digest-${day}.md`);
  await writeFile(path, digest.markdown, "utf8");
  return { path, count: digest.count };
}
