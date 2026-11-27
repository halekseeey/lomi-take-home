import type { PrismaClient } from "@lomi/db";
import type { LlmClient } from "@lomi/extraction";
import type { ExtractionQueue } from "@lomi/queue";

/**
 * Attempts per version before it is set to failed (PLAN.md "Who retries"), counted since the
 * last manual retry: `attempts - attemptBase`.
 */
export const MAX_ATTEMPTS = 3;

/** Timings of the worker; tests shorten them. */
export interface WorkerConfig {
  /** How often a running attempt extends its lease. */
  heartbeatMs: number;
  /** Delay before the next attempt after attempt n failed, at index n - 1. */
  retryDelaysMs: readonly number[];
  /** Pause between reconciler runs after the run on boot. */
  reconcileIntervalMs: number;
}

/** Timings from PLAN.md "Extraction pipeline: Redis vs Postgres". */
export const DEFAULT_CONFIG: WorkerConfig = {
  heartbeatMs: 20_000,
  retryDelaysMs: [5_000, 20_000],
  reconcileIntervalMs: 15_000,
};

/** Everything processVersion and reconcile touch, injected so tests can pass FakeLlm and short timings. */
export interface WorkerDeps {
  prisma: PrismaClient;
  queue: ExtractionQueue;
  llm: LlmClient;
  config: WorkerConfig;
}
