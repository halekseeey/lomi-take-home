import type { PrismaClient } from "@lomi/db";
import type { ExtractionQueue } from "@lomi/queue";

/** What the routes touch. Injected so tests can use their own queue and an unreachable one. */
export interface ApiDeps {
  prisma: PrismaClient;
  queue: ExtractionQueue;
}

/** Settings of the HTTP server. */
export interface ApiConfig {
  /** The one browser origin CORS allows. */
  webOrigin: string;
  /** Longest an enqueue or a health probe waits for Redis or Postgres before it counts as down. */
  dependencyTimeoutMs: number;
  /** Fastify request logging; tests turn it off. */
  logger: boolean;
}

export const DEFAULT_CONFIG: ApiConfig = {
  webOrigin: "http://localhost:5173",
  dependencyTimeoutMs: 2_000,
  logger: true,
};

/** Upload size limit from PLAN.md "Endpoints". */
export const MAX_PDF_BYTES = 10 * 1024 * 1024;

/** Dependencies and settings together, as every route registration receives them. */
export interface ApiContext extends ApiDeps {
  config: ApiConfig;
}
