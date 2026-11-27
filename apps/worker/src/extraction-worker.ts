import type { ExtractionJob } from "@lomi/queue";
import { DelayedError, Worker } from "bullmq";
import type { WorkerDeps } from "./deps.js";
import { processVersion } from "./process-version.js";

/**
 * BullMQ worker that runs processVersion for every job on `deps.queue`. Jobs carry no retry
 * state: BullMQ attempts stay at 1, and retries are driven by the attempts counter in Postgres.
 */
export function createExtractionWorker(deps: WorkerDeps, redisUrl: string, concurrency: number): Worker<ExtractionJob> {
  return new Worker<ExtractionJob>(
    deps.queue.name,
    async (job, token) => {
      const result = await processVersion(job.data.versionId, deps);
      console.info(`version ${job.data.versionId}: ${result.outcome}`, "error" in result ? result.error : "");
      // processVersion re-enqueues a retry under the same job id, but this job is still
      // active, so BullMQ ignores that add as a duplicate. Moving the active job to delayed
      // schedules the retry instead, still as one job per version.
      if (result.outcome === "retrying" && token !== undefined) {
        await job.moveToDelayed(Date.now() + result.delayMs, token);
        throw new DelayedError();
      }
    },
    { connection: { url: redisUrl }, concurrency },
  );
}
