import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, env } from "prisma/config";

// Prisma 7 does not load .env by itself. Variables that are already set (Docker, CI, tests) are
// never overridden. The repo root is resolved here instead of importing src/load-env.ts:
// Prisma's config loader ignores the "development" condition, so "#src/*" would point at dist,
// which db:generate runs before.
const rootEnv = resolve(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

/** Prisma CLI config: schema, migrations folder and DATABASE_URL from the environment. */
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: env("DATABASE_URL"),
  },
});
