import { enqueueExtraction } from "@lomi/queue";
import type { FastifyBaseLogger } from "fastify";
import type { ApiContext } from "#src/deps.js";

/**
 * Rejects when `promise` takes longer than `ms`. A BullMQ client keeps retrying a dead Redis
 * for many seconds, so without a deadline an upload would hang for as long as Redis is down.
 * The original promise is left running; its late result or failure is swallowed.
 */
export async function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  promise.catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Enqueues the version's job after its transaction committed. Redis being down must not fail
 * the request: the version is already queued in Postgres and the reconciler will enqueue it
 * (PLAN.md "Upload (API)"), so a failure is only logged.
 */
export async function enqueueAfterCommit(
  { queue, config }: Pick<ApiContext, "queue" | "config">,
  versionId: string,
  log: FastifyBaseLogger,
): Promise<void> {
  try {
    await withTimeout(enqueueExtraction(queue, versionId), config.dependencyTimeoutMs, "enqueue");
  } catch (error) {
    log.error({ err: error, versionId }, "enqueue failed; the reconciler will pick the version up");
  }
}
