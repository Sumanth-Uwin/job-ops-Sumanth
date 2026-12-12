import { randomUUID } from "node:crypto";
import type {
  SavedSearch,
  SavedSearchInput,
  SavedSearchUpdateInput,
} from "@shared/types";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/index";

function mapRow(row: typeof schema.savedSearches.$inferSelect): SavedSearch {
  return {
    id: row.id,
    name: row.name,
    provinces: row.provinces,
    cities: row.cities,
    remoteOk: row.remoteOk,
    categories: row.categories,
    keywords: row.keywords,
    excludeWords: row.excludeWords,
    enabled: row.enabled,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listSavedSearches(): Promise<SavedSearch[]> {
  const rows = db
    .select()
    .from(schema.savedSearches)
    .orderBy(schema.savedSearches.name)
    .all();
  return rows.map(mapRow);
}

export async function listEnabledSavedSearches(): Promise<SavedSearch[]> {
  const rows = db
    .select()
    .from(schema.savedSearches)
    .where(eq(schema.savedSearches.enabled, true))
    .orderBy(schema.savedSearches.name)
    .all();
  return rows.map(mapRow);
}

export async function getSavedSearch(id: string): Promise<SavedSearch | null> {
  const row = db
    .select()
    .from(schema.savedSearches)
    .where(eq(schema.savedSearches.id, id))
    .get();
  return row ? mapRow(row) : null;
}

export async function createSavedSearch(
  input: SavedSearchInput,
): Promise<SavedSearch> {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.insert(schema.savedSearches)
    .values({
      id,
      name: input.name,
      provinces: input.provinces,
      cities: input.cities,
      remoteOk: input.remoteOk,
      categories: input.categories,
      keywords: input.keywords,
      excludeWords: input.excludeWords,
      enabled: input.enabled,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const search = await getSavedSearch(id);
  if (!search) throw new Error(`Saved search ${id} was not written`);
  return search;
}

export async function updateSavedSearch(
  id: string,
  input: SavedSearchUpdateInput,
): Promise<SavedSearch | null> {
  const existing = await getSavedSearch(id);
  if (!existing) return null;

  const updates: Partial<typeof schema.savedSearches.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };
  if (input.name !== undefined) updates.name = input.name;
  if (input.provinces !== undefined) updates.provinces = input.provinces;
  if (input.cities !== undefined) updates.cities = input.cities;
  if (input.remoteOk !== undefined) updates.remoteOk = input.remoteOk;
  if (input.categories !== undefined) updates.categories = input.categories;
  if (input.keywords !== undefined) updates.keywords = input.keywords;
  if (input.excludeWords !== undefined) {
    updates.excludeWords = input.excludeWords;
  }
  if (input.enabled !== undefined) updates.enabled = input.enabled;

  db.update(schema.savedSearches)
    .set(updates)
    .where(eq(schema.savedSearches.id, id))
    .run();
  return getSavedSearch(id);
}

export async function deleteSavedSearch(id: string): Promise<boolean> {
  return db.transaction((tx) => {
    tx.delete(schema.searchMatches)
      .where(eq(schema.searchMatches.savedSearchId, id))
      .run();
    const result = tx
      .delete(schema.savedSearches)
      .where(eq(schema.savedSearches.id, id))
      .run();
    return result.changes > 0;
  });
}
