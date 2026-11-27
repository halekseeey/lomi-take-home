import { prisma } from "@lomi/db";
import { createQueue } from "@lomi/queue";
import { DEFAULT_CONFIG } from "#src/deps.js";
import { buildServer } from "#src/server.js";

async function main(): Promise<void> {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) throw new Error("REDIS_URL is not set");
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`PORT is not a valid port: ${process.env.PORT}`);

  const queue = createQueue(redisUrl);
  const app = await buildServer(
    { prisma, queue },
    { webOrigin: process.env.WEB_ORIGIN ?? DEFAULT_CONFIG.webOrigin },
  );

  // Close in reverse order of use so in-flight requests finish before their connections go.
  const shutdown = async (signal: string): Promise<void> => {
    app.log.info(`${signal}: shutting down`);
    try {
      await app.close();
      await queue.close();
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

  await app.listen({ port, host: "0.0.0.0" });
}

main().catch((error: unknown) => {
  console.error("api failed to start", error);
  process.exit(1);
});
