import { prisma } from "@lomi/db";
import { createLlmClient } from "@lomi/extraction";
import { createQueue } from "@lomi/queue";
import { DEFAULT_CONFIG, type WorkerDeps } from "./deps.js";
import { createExtractionWorker } from "./extraction-worker.js";
import { startReconcileLoop } from "./reconcile.js";

// Jobs spend almost all their time waiting on the LLM, so a few run side by side.
const CONCURRENCY = 4;

function main(): void {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) throw new Error("REDIS_URL is not set");

  // createLlmClient throws on a bad configuration, so the worker fails at boot, not per job.
  const deps: WorkerDeps = {
    prisma,
    queue: createQueue(redisUrl),
    llm: createLlmClient(process.env),
    config: DEFAULT_CONFIG,
  };
  const worker = createExtractionWorker(deps, redisUrl, CONCURRENCY);
  worker.on("error", (error) => console.error("worker error", error));
  const stopReconcile = startReconcileLoop(deps);
  console.info(`worker started on queue "${deps.queue.name}" with model ${deps.llm.model}`);

  // On SIGTERM (docker stop) the worker finishes its active jobs before closing. If it is
  // killed first, their leases expire and the reconciler hands them to the next worker.
  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`${signal}: shutting down`);
    try {
      await stopReconcile();
      await worker.close();
      await deps.queue.close();
    } finally {
      await prisma.$disconnect();
    }
  };
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      shutdown(signal).catch((error: unknown) => {
        console.error("shutdown failed", error);
        process.exitCode = 1;
      });
    });
  }
}

main();
