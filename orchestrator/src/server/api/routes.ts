/**
 * API routes for the orchestrator.
 */

import { Router } from "express";
import { autofillRouter } from "./routes/autofill";
import { backupRouter } from "./routes/backup";
import { databaseRouter } from "./routes/database";
import { demoRouter } from "./routes/demo";
import { digestRouter } from "./routes/digest";
import { extractorHealthRouter } from "./routes/extractor-health";
import { ghostwriterRouter } from "./routes/ghostwriter";
import { jobsRouter } from "./routes/jobs";
import { manualJobsRouter } from "./routes/manual-jobs";
import { onboardingRouter } from "./routes/onboarding";
import { pipelineRouter } from "./routes/pipeline";
import { postApplicationProvidersRouter } from "./routes/post-application-providers";
import { postApplicationReviewRouter } from "./routes/post-application-review";
import { profileRouter } from "./routes/profile";
import { savedSearchesRouter } from "./routes/saved-searches";
import { scoreAllRouter } from "./routes/score-all";
import { settingsRouter } from "./routes/settings";
import { tailoringRouter } from "./routes/tailoring";
import { tracerLinksRouter } from "./routes/tracer-links";
import { visaSponsorsRouter } from "./routes/visa-sponsors";
import { watchlistRouter } from "./routes/watchlist";
import { webhookRouter } from "./routes/webhook";

export const apiRouter = Router();

apiRouter.use("/autofill", autofillRouter);
// Mounted before jobsRouter so "/score-all" is never captured as a job id.
apiRouter.use("/jobs/score-all", scoreAllRouter);
apiRouter.use("/jobs", jobsRouter);
apiRouter.use("/jobs/:id/chat", ghostwriterRouter);
apiRouter.use("/demo", demoRouter);
apiRouter.use("/settings", settingsRouter);
apiRouter.use("/pipeline", pipelineRouter);
apiRouter.use("/post-application", postApplicationProvidersRouter);
apiRouter.use("/post-application", postApplicationReviewRouter);
apiRouter.use("/manual-jobs", manualJobsRouter);
apiRouter.use("/webhook", webhookRouter);
apiRouter.use("/profile", profileRouter);
apiRouter.use("/database", databaseRouter);
apiRouter.use("/visa-sponsors", visaSponsorsRouter);
apiRouter.use("/onboarding", onboardingRouter);
apiRouter.use("/backups", backupRouter);
apiRouter.use("/tailoring", tailoringRouter);
apiRouter.use("/tracer-links", tracerLinksRouter);
apiRouter.use("/watchlist", watchlistRouter);
apiRouter.use("/saved-searches", savedSearchesRouter);
apiRouter.use("/digest", digestRouter);
apiRouter.use("/", extractorHealthRouter);
