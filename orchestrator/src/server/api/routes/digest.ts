import { badRequest, toAppError } from "@infra/errors";
import { fail, ok } from "@infra/http";
import {
  buildDailyDigest,
  type DigestData,
  saveDailyDigest,
} from "@server/services/daily-digest";
import { type Request, type Response, Router } from "express";
import { z } from "zod";

export const digestRouter = Router();

const hoursSchema = z.coerce.number().int().min(1).max(168).default(24);

/**
 * GET /api/digest?hours=24 - Jobs discovered in the last N hours (max 7 days)
 */
digestRouter.get("/", async (req: Request, res: Response) => {
  const parsed = hoursSchema.safeParse(req.query.hours ?? undefined);
  if (!parsed.success) {
    fail(res, badRequest("hours must be an integer from 1 to 168"));
    return;
  }
  try {
    ok<DigestData>(res, await buildDailyDigest(parsed.data));
  } catch (error) {
    fail(res, toAppError(error));
  }
});

/**
 * POST /api/digest/save?hours=24 - Write the digest Markdown to DATA_DIR/digests
 */
digestRouter.post("/save", async (req: Request, res: Response) => {
  const parsed = hoursSchema.safeParse(req.query.hours ?? undefined);
  if (!parsed.success) {
    fail(res, badRequest("hours must be an integer from 1 to 168"));
    return;
  }
  try {
    ok(res, await saveDailyDigest(parsed.data));
  } catch (error) {
    fail(res, toAppError(error));
  }
});
