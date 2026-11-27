import { enqueueExtraction } from "@lomi/queue";
import { MAX_ATTEMPTS, type WorkerDeps } from "./deps.js";

/** lastError of a version whose last attempt died without a result. */
export const WORKER_LOST_VERSION = "worker lost during extraction";

/** error of an attempt whose worker stopped heartbeating before it finished. */
export const WORKER_LOST_ATTEMPT = "worker lost";

/** Rows each reconciler rule acted on. */
export interface ReconcileResult {
  enqueued: number;
  failedVersions: number;
  failedAttempts: number;
}

/**
 * Rebuilds the queue from Postgres (PLAN.md "Reconciler"). Redis may have lost every job
 * (FLUSHALL, a Redis restart, an enqueue that failed while Redis was down), and a worker may
 * have died mid-attempt. Each rule is a single statement on Postgres state, so running it
 * again, or alongside workers, is safe: enqueueing an already waiting job is ignored, and an
 * extra job is turned into a no-op by the claim.
 */
export async function reconcile({ prisma, queue }: Pick<WorkerDeps, "prisma" | "queue">): Promise<ReconcileResult> {
  // Rule 1: queued versions, and rule 2: extracting versions whose worker died with attempts
  // left since the last manual retry. The claim accepts an expired lease, so the job starts
  // the next attempt.
  const due = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "DocumentVersion"
    WHERE status = 'queued'
       OR (status = 'extracting' AND "leaseUntil" < now() AND attempts - "attemptBase" < ${MAX_ATTEMPTS})
    ORDER BY "createdAt", version`;
  for (const { id } of due) await enqueueExtraction(queue, id);

  // Rule 2, out of attempts: no attempt will run again, so the version is failed. The
  // conditions are re-checked by this UPDATE, so a worker that commits first wins.
  const failedVersions = await prisma.$executeRaw`
    UPDATE "DocumentVersion"
    SET status = 'failed', "leaseUntil" = NULL, "lastError" = ${WORKER_LOST_VERSION}
    WHERE status = 'extracting' AND "leaseUntil" < now() AND attempts - "attemptBase" >= ${MAX_ATTEMPTS}`;

  // Rule 3: attempt rows left running by a dead worker, or by a stale worker that was fenced
  // out. A version without a lease (no longer extracting) has no live attempt either.
  const failedAttempts = await prisma.$executeRaw`
    UPDATE "ExtractionAttempt" a
    SET outcome = 'failed', error = ${WORKER_LOST_ATTEMPT}, "finishedAt" = now()
    FROM "DocumentVersion" v
    WHERE a."versionId" = v.id AND a.outcome = 'running'
      AND (v."leaseUntil" IS NULL OR v."leaseUntil" < now())`;

  return { enqueued: due.length, failedVersions, failedAttempts };
}

/**
 * Runs reconcile now and then `reconcileIntervalMs` after each run finishes, so runs never
 * overlap. Errors (Postgres or Redis down) are logged and the next run tries again. The
 * returned function stops the loop and waits for a run in progress.
 */
export function startReconcileLoop(deps: Pick<WorkerDeps, "prisma" | "queue" | "config">): () => Promise<void> {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();

  const tick = (): void => {
    running = reconcile(deps).then(
      (result) => {
        if (result.enqueued + result.failedVersions + result.failedAttempts > 0) console.info("reconcile", result);
      },
      (error: unknown) => console.error("reconcile failed", error),
    ).then(() => {
      if (!stopped) timer = setTimeout(tick, deps.config.reconcileIntervalMs);
    });
  };
  tick();

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
