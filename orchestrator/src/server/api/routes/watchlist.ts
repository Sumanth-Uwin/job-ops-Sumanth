import { badRequest, notFound } from "@infra/errors";
import { asyncRoute, fail, ok } from "@infra/http";
import { logger } from "@infra/logger";
import { sanitizeUnknown } from "@infra/sanitize";
import { isDemoMode, sendDemoBlocked } from "@server/config/demo";
import * as watchlistRepo from "@server/repositories/watchlist";
import {
  getScrapeScheduleConfig,
  updateScheduleSettings,
} from "@server/services/scrape-scheduler";
import { runWatchlistScrape } from "@server/services/watchlist-scraper";
import { ATS_TYPES, isWatchlistScraperAtsType } from "@shared/types";
import { type Request, type Response, Router } from "express";
import { z } from "zod";

export const watchlistRouter = Router();

const createSchema = z.object({
  atsType: z.enum(ATS_TYPES),
  companyName: z.string().trim().min(1).max(200),
  careerUrl: z.string().url().max(500),
});

const updateSchema = z.object({
  companyName: z.string().trim().min(1).max(200).optional(),
  careerUrl: z.string().url().max(500).optional(),
  enabled: z.boolean().optional(),
});

watchlistRouter.get(
  "/",
  asyncRoute(async (_req: Request, res: Response) => {
    // Seeds the company list on first open, so the Companies page is never empty.
    try {
      await watchlistRepo.seedWatchlistFromFileOnce();
    } catch (error) {
      logger.warn("Could not seed company list", {
        error: sanitizeUnknown(error),
      });
    }
    const entries = await watchlistRepo.listWatchlistEntries();
    ok(res, { entries });
  }),
);

watchlistRouter.get(
  "/schedule",
  asyncRoute(async (_req: Request, res: Response) => {
    const config = await getScrapeScheduleConfig();
    ok(res, config);
  }),
);

watchlistRouter.patch(
  "/schedule",
  asyncRoute(async (req: Request, res: Response) => {
    if (isDemoMode()) {
      return sendDemoBlocked(res, "Schedule management is disabled in demo.", {
        route: "PATCH /api/watchlist/schedule",
      });
    }

    const input = z
      .object({
        enabled: z.boolean().optional(),
        intervalHours: z.number().int().min(1).max(168).optional(),
      })
      .parse(req.body);

    const config = await updateScheduleSettings(input);
    ok(res, config);
  }),
);

watchlistRouter.post(
  "/scrape-all",
  asyncRoute(async (_req: Request, res: Response) => {
    if (isDemoMode()) {
      return sendDemoBlocked(res, "Scraping is disabled in demo.", {
        route: "POST /api/watchlist/scrape-all",
      });
    }

    const entries = await watchlistRepo.listWatchlistEntries();
    // Only platforms with a direct watchlist scraper; the rest are read by the
    // pipeline run.
    const enabled = entries.filter(
      (e) => e.enabled && isWatchlistScraperAtsType(e.atsType),
    );

    if (enabled.length === 0) {
      ok(res, { scraped: 0, results: [] });
      return;
    }

    logger.info("Scraping all enabled watchlist entries", {
      count: enabled.length,
    });

    const results = [];
    for (const entry of enabled) {
      const result = await runWatchlistScrape(entry);
      results.push({ id: entry.id, companyName: entry.companyName, ...result });
    }

    ok(res, { scraped: results.length, results });
  }),
);

watchlistRouter.post(
  "/",
  asyncRoute(async (req: Request, res: Response) => {
    if (isDemoMode()) {
      return sendDemoBlocked(res, "Watchlist management is disabled in demo.", {
        route: "POST /api/watchlist",
      });
    }

    const input = createSchema.parse(req.body);
    const entry = await watchlistRepo.createWatchlistEntry(input);
    await watchlistRepo.syncWatchlistSettings();
    logger.info("Watchlist entry created", {
      id: entry.id,
      atsType: entry.atsType,
      companyName: entry.companyName,
    });
    ok(res, entry, 201);
  }),
);

watchlistRouter.get(
  "/:id",
  asyncRoute(async (req: Request, res: Response) => {
    const entry = await watchlistRepo.getWatchlistEntry(req.params.id);
    if (!entry) {
      fail(res, notFound("Watchlist entry not found."));
      return;
    }
    ok(res, entry);
  }),
);

watchlistRouter.patch(
  "/:id",
  asyncRoute(async (req: Request, res: Response) => {
    if (isDemoMode()) {
      return sendDemoBlocked(res, "Watchlist management is disabled in demo.", {
        route: "PATCH /api/watchlist/:id",
      });
    }

    const input = updateSchema.parse(req.body);
    const entry = await watchlistRepo.updateWatchlistEntry(
      req.params.id,
      input,
    );
    if (!entry) {
      fail(res, notFound("Watchlist entry not found."));
      return;
    }
    await watchlistRepo.syncWatchlistSettings();
    ok(res, entry);
  }),
);

watchlistRouter.delete(
  "/:id",
  asyncRoute(async (req: Request, res: Response) => {
    if (isDemoMode()) {
      return sendDemoBlocked(res, "Watchlist management is disabled in demo.", {
        route: "DELETE /api/watchlist/:id",
      });
    }

    const deleted = await watchlistRepo.deleteWatchlistEntry(req.params.id);
    if (!deleted) {
      fail(res, notFound("Watchlist entry not found."));
      return;
    }
    await watchlistRepo.syncWatchlistSettings();
    ok(res, { deleted: true });
  }),
);

watchlistRouter.post(
  "/:id/scrape",
  asyncRoute(async (req: Request, res: Response) => {
    if (isDemoMode()) {
      return sendDemoBlocked(res, "Scraping is disabled in demo.", {
        route: "POST /api/watchlist/:id/scrape",
      });
    }

    const entry = await watchlistRepo.getWatchlistEntry(req.params.id);
    if (!entry) {
      fail(res, notFound("Watchlist entry not found."));
      return;
    }

    if (!entry.enabled) {
      fail(res, badRequest("This watchlist entry is disabled."));
      return;
    }

    logger.info("Manual watchlist scrape triggered", {
      id: entry.id,
      atsType: entry.atsType,
      companyName: entry.companyName,
    });

    const result = await runWatchlistScrape(entry);
    ok(res, result);
  }),
);
