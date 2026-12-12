import { logger } from "@infra/logger";
import * as jobsRepo from "@server/repositories/jobs";
import type { CreateJobInput } from "@shared/types";
import { progressHelpers } from "../progress";

export async function importJobsStep(args: {
  discoveredJobs: CreateJobInput[];
}): Promise<{ created: number; skipped: number; newJobIds: string[] }> {
  logger.info("Importing discovered jobs");
  const urls = args.discoveredJobs.map((job) => job.jobUrl);
  const idsBefore = await jobsRepo.getJobIdsByUrls(urls);

  const { created, skipped } = await jobsRepo.createJobs(args.discoveredJobs);

  const idsAfter = await jobsRepo.getJobIdsByUrls(urls);
  const newJobIds = [...idsAfter]
    .filter(([url]) => !idsBefore.has(url))
    .map(([, id]) => id);
  logger.info("Import step complete", { created, skipped });

  progressHelpers.importComplete(created, skipped);

  return { created, skipped, newJobIds };
}
