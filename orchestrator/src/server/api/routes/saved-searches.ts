import { badRequest, notFound } from "@infra/errors";
import { asyncRoute, fail, ok } from "@infra/http";
import { logger } from "@infra/logger";
import { isDemoMode, sendDemoBlocked } from "@server/config/demo";
import * as savedSearchesRepo from "@server/repositories/saved-searches";
import { tryRematchSavedSearch } from "@server/services/saved-search-matching";
import {
  SAVED_SEARCH_PROVINCE_CODES,
  type SavedSearch,
  type SavedSearchInput,
} from "@shared/types";
import { type Request, type Response, Router } from "express";
import { z } from "zod";

export const savedSearchesRouter = Router();

const MAX_TERMS = 50;
const MAX_TERM_LENGTH = 100;

// Trims, drops blanks, and removes duplicates (case-insensitive).
const termListSchema = z
  .array(z.string().trim().max(MAX_TERM_LENGTH))
  .max(MAX_TERMS)
  .transform((terms) => {
    const seen = new Set<string>();
    return terms.filter((term) => {
      if (term.length === 0) return false;
      const key = term.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

const provinceCodeSchema = z
  .string()
  .trim()
  .transform((code) => code.toUpperCase())
  .pipe(z.enum(SAVED_SEARCH_PROVINCE_CODES as [string, ...string[]]));

const searchFieldsSchema = {
  name: z.string().trim().min(1).max(MAX_TERM_LENGTH),
  provinces: z.array(provinceCodeSchema).max(13),
  cities: termListSchema,
  remoteOk: z.boolean(),
  categories: termListSchema,
  keywords: termListSchema,
  excludeWords: termListSchema,
  enabled: z.boolean(),
};

const createSchema = z
  .object({
    name: searchFieldsSchema.name,
    provinces: searchFieldsSchema.provinces.default([]),
    cities: searchFieldsSchema.cities.default([]),
    remoteOk: searchFieldsSchema.remoteOk.default(false),
    categories: searchFieldsSchema.categories.default([]),
    keywords: searchFieldsSchema.keywords.default([]),
    excludeWords: searchFieldsSchema.excludeWords.default([]),
    enabled: searchFieldsSchema.enabled.default(true),
  })
  .strict();

const updateSchema = z
  .object({
    name: searchFieldsSchema.name.optional(),
    provinces: searchFieldsSchema.provinces.optional(),
    cities: searchFieldsSchema.cities.optional(),
    remoteOk: searchFieldsSchema.remoteOk.optional(),
    categories: searchFieldsSchema.categories.optional(),
    keywords: searchFieldsSchema.keywords.optional(),
    excludeWords: searchFieldsSchema.excludeWords.optional(),
    enabled: searchFieldsSchema.enabled.optional(),
  })
  .strict();

/** A search must name at least one place, category, or keyword to match on. */
export function hasPositiveCriteria(
  search: Pick<
    SavedSearchInput,
    "provinces" | "cities" | "remoteOk" | "categories" | "keywords"
  >,
): boolean {
  return (
    search.provinces.length > 0 ||
    search.cities.length > 0 ||
    search.remoteOk ||
    search.categories.length > 0 ||
    search.keywords.length > 0
  );
}

export const CRITERIA_REQUIRED_MESSAGE =
  "Set at least one province, city, remote option, category, or keyword.";

export const savedSearchCreateSchema = createSchema.refine(
  hasPositiveCriteria,
  {
    message: CRITERIA_REQUIRED_MESSAGE,
  },
);

export const savedSearchUpdateSchema = updateSchema;

export function parseSavedSearchCreate(body: unknown) {
  return savedSearchCreateSchema.safeParse(body);
}

export function parseSavedSearchUpdate(body: unknown) {
  return updateSchema.safeParse(body);
}

function sendValidationError(res: Response, error: z.ZodError): void {
  fail(res, badRequest("Invalid saved search.", error.flatten()));
}

savedSearchesRouter.get(
  "/",
  asyncRoute(async (_req: Request, res: Response) => {
    const searches = await savedSearchesRepo.listSavedSearches();
    ok(res, { searches });
  }),
);

savedSearchesRouter.post(
  "/",
  asyncRoute(async (req: Request, res: Response) => {
    if (isDemoMode()) {
      return sendDemoBlocked(res, "Saved searches are disabled in demo.", {
        route: "POST /api/saved-searches",
      });
    }

    const parsed = parseSavedSearchCreate(req.body);
    if (!parsed.success) {
      return sendValidationError(res, parsed.error);
    }

    const search: SavedSearch = await savedSearchesRepo.createSavedSearch(
      parsed.data,
    );
    logger.info("Saved search created", { id: search.id });
    // Backfill matches for jobs that already exist; otherwise enabling a
    // search would shrink pipeline selection to only newly imported jobs.
    await tryRematchSavedSearch(search);
    ok(res, search, 201);
  }),
);

savedSearchesRouter.patch(
  "/:id",
  asyncRoute(async (req: Request, res: Response) => {
    if (isDemoMode()) {
      return sendDemoBlocked(res, "Saved searches are disabled in demo.", {
        route: "PATCH /api/saved-searches/:id",
      });
    }

    const parsed = parseSavedSearchUpdate(req.body);
    if (!parsed.success) {
      return sendValidationError(res, parsed.error);
    }

    const existing = await savedSearchesRepo.getSavedSearch(req.params.id);
    if (!existing) {
      fail(res, notFound("Saved search not found."));
      return;
    }

    // Check the criteria as they will be after the update.
    const merged = { ...existing, ...parsed.data };
    if (!hasPositiveCriteria(merged)) {
      fail(res, badRequest(CRITERIA_REQUIRED_MESSAGE));
      return;
    }

    const search = await savedSearchesRepo.updateSavedSearch(
      req.params.id,
      parsed.data,
    );
    if (!search) {
      fail(res, notFound("Saved search not found."));
      return;
    }
    // Criteria or enabled state may have changed: drop and rebuild this
    // search's matches against all jobs.
    await tryRematchSavedSearch(search);
    ok(res, search);
  }),
);

savedSearchesRouter.delete(
  "/:id",
  asyncRoute(async (req: Request, res: Response) => {
    if (isDemoMode()) {
      return sendDemoBlocked(res, "Saved searches are disabled in demo.", {
        route: "DELETE /api/saved-searches/:id",
      });
    }

    const deleted = await savedSearchesRepo.deleteSavedSearch(req.params.id);
    if (!deleted) {
      fail(res, notFound("Saved search not found."));
      return;
    }
    ok(res, { deleted: true });
  }),
);
