import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ApiContext } from "#src/deps.js";
import { sendJson } from "#src/reply.js";
import { withTimeout } from "#src/redis.js";

const componentSchema = z.enum(["ok", "down"]);

/** Response of `GET /health`: the status of each dependency. */
const healthSchema = z.object({
  status: componentSchema,
  postgres: componentSchema,
  redis: componentSchema,
});

async function check(probe: () => Promise<unknown>, timeoutMs: number): Promise<"ok" | "down"> {
  try {
    await withTimeout(probe(), timeoutMs, "health probe");
    return "ok";
  } catch {
    return "down";
  }
}

/** `GET /health`: 200 when Postgres and Redis both answer, 503 with the failing part otherwise. */
export function registerHealthRoutes(app: FastifyInstance, { prisma, queue, config }: ApiContext): void {
  app.get("/health", async (_request, reply) => {
    const [postgres, redis] = await Promise.all([
      check(() => prisma.$queryRaw`SELECT 1`, config.dependencyTimeoutMs),
      check(() => queue.getJobCounts("waiting"), config.dependencyTimeoutMs),
    ]);
    const healthy = postgres === "ok" && redis === "ok";
    return sendJson(reply, healthSchema, { status: healthy ? "ok" : "down", postgres, redis }, healthy ? 200 : 503);
  });
}
