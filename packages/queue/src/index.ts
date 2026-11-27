import { Queue } from "bullmq";

/** Name of the BullMQ queue that carries extraction jobs. */
export const EXTRACTION_QUEUE = "extraction";

/** Name of every job on the extraction queue. */
export const EXTRACT_JOB = "extract";

/**
 * The whole job payload. Postgres holds every state a user can see, so a job is only a pointer
 * to a version row; losing it loses nothing the reconciler cannot rebuild.
 */
export interface ExtractionJob {
  versionId: string;
}

/** A BullMQ queue of extraction jobs. */
export type ExtractionQueue = Queue<ExtractionJob, unknown, typeof EXTRACT_JOB>;

/** Options of one enqueue; `delayMs` postpones the job, as the worker's retry backoff does. */
export interface EnqueueOptions {
  delayMs?: number;
}

/**
 * Queue client for the extraction queue. `name` defaults to EXTRACTION_QUEUE; tests pass their
 * own so that each test has an isolated queue.
 */
export function createQueue(redisUrl: string, name: string = EXTRACTION_QUEUE): ExtractionQueue {
  return new Queue<ExtractionJob, unknown, typeof EXTRACT_JOB>(name, { connection: { url: redisUrl } });
}

/**
 * Adds the extraction job of one version. The job id is the version id, so while a job for the
 * version is waiting, delayed or active, BullMQ ignores the add: the upload, the reconciler and
 * the worker can all enqueue the same version without creating duplicates. Finished jobs are
 * removed, so a later add for the same version is accepted again.
 */
export async function enqueueExtraction(
  queue: ExtractionQueue,
  versionId: string,
  { delayMs }: EnqueueOptions = {},
): Promise<void> {
  await queue.add(
    EXTRACT_JOB,
    { versionId },
    { jobId: versionId, removeOnComplete: true, removeOnFail: true, ...(delayMs ? { delay: delayMs } : {}) },
  );
}
