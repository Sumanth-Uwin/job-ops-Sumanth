import { serviceUnavailable, toAppError, unauthorized } from "@infra/errors";
import { fail, ok, okWithMeta } from "@infra/http";
import { logger } from "@infra/logger";
import { runWithRequestContext } from "@infra/request-context";
import { safeEqualStrings } from "@infra/secure-compare";
import { isDemoMode } from "@server/config/demo";
import { runPipeline } from "@server/pipeline/index";
import { simulatePipelineRun } from "@server/services/demo-simulator";
import { type Request, type Response, Router } from "express";

export const webhookRouter = Router();

/**
 * Check the `Authorization: Bearer <WEBHOOK_SECRET>` header in constant time.
 */
function hasValidWebhookToken(
  authHeader: string | undefined,
  expectedToken: string,
): boolean {
  if (!authHeader) return false;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match?.[1]) return false;
  return safeEqualStrings(match[1].trim(), expectedToken);
}

/**
 * POST /api/webhook/trigger - Webhook endpoint for n8n to trigger the pipeline.
 *
 * Fails closed: the endpoint is disabled unless WEBHOOK_SECRET is configured.
 * It is exempt from Basic Auth because it is authenticated by its own bearer
 * secret (see createBasicAuthGuard in app.ts).
 */
webhookRouter.post("/trigger", async (req: Request, res: Response) => {
  const expectedToken = process.env.WEBHOOK_SECRET?.trim();

  if (!expectedToken) {
    logger.warn("Webhook trigger rejected: WEBHOOK_SECRET is not configured", {
      route: "POST /api/webhook/trigger",
    });
    return fail(
      res,
      serviceUnavailable(
        "Webhook trigger is disabled. Set WEBHOOK_SECRET on the server and send it as 'Authorization: Bearer <secret>'.",
      ),
    );
  }

  if (!hasValidWebhookToken(req.headers.authorization, expectedToken)) {
    return fail(res, unauthorized());
  }

  try {
    if (isDemoMode()) {
      const simulated = await simulatePipelineRun();
      return okWithMeta(
        res,
        {
          message: "Pipeline trigger simulated in demo mode",
          triggeredAt: new Date().toISOString(),
          runId: simulated.runId,
        },
        { simulated: true },
      );
    }

    // Start pipeline in background
    runWithRequestContext({}, () => {
      runPipeline().catch((error) => {
        logger.error("Webhook-triggered pipeline run failed", error);
      });
    });

    ok(res, {
      message: "Pipeline triggered",
      triggeredAt: new Date().toISOString(),
    });
  } catch (error) {
    fail(res, toAppError(error));
  }
});
