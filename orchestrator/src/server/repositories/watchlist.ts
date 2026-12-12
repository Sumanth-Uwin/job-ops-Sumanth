import { randomUUID } from "node:crypto";
import { logger } from "@infra/logger";
import { sanitizeUnknown } from "@infra/sanitize";
import {
  type AtsType,
  WATCHLIST_SCRAPER_ATS_TYPES,
  type WatchlistCreateInput,
  type WatchlistEntry,
  type WatchlistUpdateInput,
} from "@shared/types";
import { and, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { db, schema } from "../db/index";
import {
  isIcimsBoardUrl,
  isWorkdayBoardUrl,
  loadSeedTargets,
  seedToWatchlistRow,
  toAtsTargets,
} from "../services/targets-seed";
import * as settingsRepo from "./settings";

function mapRow(
  row: typeof schema.watchlistEntries.$inferSelect,
): WatchlistEntry {
  return {
    id: row.id,
    atsType: row.atsType as AtsType,
    companyName: row.companyName,
    careerUrl: row.careerUrl,
    enabled: row.enabled,
    lastScrapedAt: row.lastScrapedAt,
    lastJobCount: row.lastJobCount,
    lastError: row.lastError,
    nextScrapeAt: row.nextScrapeAt,
    intervalMinutes: row.intervalMinutes,
    contentHash: row.contentHash,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listWatchlistEntries(): Promise<WatchlistEntry[]> {
  const rows = db
    .select()
    .from(schema.watchlistEntries)
    .orderBy(schema.watchlistEntries.companyName)
    .all();
  return rows.map(mapRow);
}

export async function getWatchlistEntry(
  id: string,
): Promise<WatchlistEntry | null> {
  const row = db
    .select()
    .from(schema.watchlistEntries)
    .where(eq(schema.watchlistEntries.id, id))
    .get();
  return row ? mapRow(row) : null;
}

export async function getEnabledEntriesByAtsType(
  atsType: AtsType,
): Promise<WatchlistEntry[]> {
  const rows = db
    .select()
    .from(schema.watchlistEntries)
    .where(eq(schema.watchlistEntries.atsType, atsType))
    .all();
  return rows.filter((r) => r.enabled).map(mapRow);
}

// Enabled entries whose next scrape is unset or no later than nowIso. ISO
// strings in the same format compare correctly as text. Only platforms the
// watchlist scraper can read are returned; the rest (Phenom, SuccessFactors,
// Avature, TalentBrew, unknown) are read by the pipeline run instead.
export async function listDueWatchlistEntries(
  nowIso: string,
): Promise<WatchlistEntry[]> {
  const rows = db
    .select()
    .from(schema.watchlistEntries)
    .where(
      and(
        eq(schema.watchlistEntries.enabled, true),
        inArray(schema.watchlistEntries.atsType, [
          ...WATCHLIST_SCRAPER_ATS_TYPES,
        ]),
        or(
          isNull(schema.watchlistEntries.nextScrapeAt),
          lte(schema.watchlistEntries.nextScrapeAt, nowIso),
        ),
      ),
    )
    .orderBy(schema.watchlistEntries.companyName)
    .all();
  return rows.map(mapRow);
}

export async function setWatchlistInterval(
  id: string,
  intervalMinutes: number,
): Promise<void> {
  db.update(schema.watchlistEntries)
    .set({ intervalMinutes, updatedAt: new Date().toISOString() })
    .where(eq(schema.watchlistEntries.id, id))
    .run();
}

export async function createWatchlistEntry(
  input: WatchlistCreateInput,
): Promise<WatchlistEntry> {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.insert(schema.watchlistEntries)
    .values({
      id,
      atsType: input.atsType,
      companyName: input.companyName,
      careerUrl: input.careerUrl,
      enabled: true,
      lastJobCount: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const entry = await getWatchlistEntry(id);
  return entry!;
}

export async function updateWatchlistEntry(
  id: string,
  input: WatchlistUpdateInput,
): Promise<WatchlistEntry | null> {
  const existing = await getWatchlistEntry(id);
  if (!existing) return null;

  const updates: Record<string, unknown> = {
    updatedAt: new Date().toISOString(),
  };
  if (input.companyName !== undefined) updates.companyName = input.companyName;
  if (input.careerUrl !== undefined) updates.careerUrl = input.careerUrl;
  if (input.enabled !== undefined) updates.enabled = input.enabled;

  db.update(schema.watchlistEntries)
    .set(updates)
    .where(eq(schema.watchlistEntries.id, id))
    .run();
  return getWatchlistEntry(id);
}

export async function deleteWatchlistEntry(id: string): Promise<boolean> {
  const result = db
    .delete(schema.watchlistEntries)
    .where(eq(schema.watchlistEntries.id, id))
    .run();
  return result.changes > 0;
}

// Adds the companies from the seed file. It runs only once: a company deleted
// in the UI must not come back on the next sync.
export async function seedWatchlistFromFileOnce(): Promise<number> {
  const seeded = await settingsRepo.getSetting("targetsSeeded");
  if (seeded === "1") return 0;

  // Two companies can share a careers page, so the company name is part of the key.
  const keyOf = (atsType: string, companyName: string, careerUrl: string) =>
    `${atsType}|${companyName.toLowerCase()}|${careerUrl}`;
  const known = new Set(
    (await listWatchlistEntries()).map((e) =>
      keyOf(e.atsType, e.companyName, e.careerUrl),
    ),
  );
  let added = 0;
  for (const target of loadSeedTargets()) {
    const row = seedToWatchlistRow(target);
    if (!row) continue;
    const key = keyOf(row.atsType, row.companyName, row.careerUrl);
    if (known.has(key)) continue;
    await createWatchlistEntry({
      atsType: row.atsType as AtsType,
      companyName: row.companyName,
      careerUrl: row.careerUrl,
    });
    known.add(key);
    added += 1;
  }

  await settingsRepo.setSetting("targetsSeeded", "1");
  return added;
}

// Copies the enabled watchlist into the settings the extractors read. Call it
// whenever the list changes, and at the start of every pipeline run.
export async function syncWatchlistSettings(): Promise<void> {
  try {
    const added = await seedWatchlistFromFileOnce();
    if (added > 0) {
      logger.info("Seeded company list", { added });
    }
  } catch (error) {
    logger.warn("Could not seed company list", {
      error: sanitizeUnknown(error),
    });
  }

  const entries = await listWatchlistEntries();
  const enabled = entries.filter((e) => e.enabled);

  const workday = enabled
    .filter((e) => e.atsType === "workday" && isWorkdayBoardUrl(e.careerUrl))
    .map((e) => ({ companyName: e.companyName, careerUrl: e.careerUrl }));
  const icims = enabled
    .filter((e) => e.atsType === "icims" && isIcimsBoardUrl(e.careerUrl))
    .map((e) => ({ companyName: e.companyName, careerUrl: e.careerUrl }));
  const entriesOf = (atsType: AtsType) =>
    enabled
      .filter((e) => e.atsType === atsType)
      .map((e) => ({ companyName: e.companyName, careerUrl: e.careerUrl }));
  const phenom = entriesOf("phenom");
  const successfactors = entriesOf("successfactors");
  const avature = entriesOf("avature");
  const talentbrew = entriesOf("talentbrew");
  const atsTargets = toAtsTargets(enabled);

  await settingsRepo.setSetting(
    "workdayWatchlist",
    workday.length > 0 ? JSON.stringify(workday) : null,
  );
  await settingsRepo.setSetting(
    "icimsWatchlist",
    icims.length > 0 ? JSON.stringify(icims) : null,
  );
  await settingsRepo.setSetting(
    "successfactorsWatchlist",
    successfactors.length > 0 ? JSON.stringify(successfactors) : null,
  );
  await settingsRepo.setSetting(
    "phenomWatchlist",
    phenom.length > 0 ? JSON.stringify(phenom) : null,
  );
  await settingsRepo.setSetting(
    "avatureWatchlist",
    avature.length > 0 ? JSON.stringify(avature) : null,
  );
  await settingsRepo.setSetting(
    "talentbrewWatchlist",
    talentbrew.length > 0 ? JSON.stringify(talentbrew) : null,
  );
  await settingsRepo.setSetting(
    "atsTargets",
    atsTargets.length > 0 ? JSON.stringify(atsTargets) : null,
  );
}

// Stores the hash of the page markdown after a successful read. Only a
// successful read is stored, so a failed extraction is retried next run.
export async function setWatchlistContentHash(
  id: string,
  contentHash: string,
): Promise<void> {
  db.update(schema.watchlistEntries)
    .set({ contentHash, updatedAt: new Date().toISOString() })
    .where(eq(schema.watchlistEntries.id, id))
    .run();
}

export async function markScraped(
  id: string,
  jobCount: number,
  error?: string,
  nextScrapeAt?: string,
): Promise<void> {
  db.update(schema.watchlistEntries)
    .set({
      lastScrapedAt: new Date().toISOString(),
      lastJobCount: jobCount,
      lastError: error ?? null,
      ...(nextScrapeAt !== undefined ? { nextScrapeAt } : {}),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(schema.watchlistEntries.id, id))
    .run();
}
