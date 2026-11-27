import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path of the repository root. This file lives in packages/db/src (or dist). */
export const REPO_ROOT = resolve(fileURLToPath(import.meta.url), "../../../..");

/**
 * Loads the repo-root .env into process.env for local runs of the seed script. Variables that
 * are already set win, so Docker and CI environments are never overridden.
 */
export function loadRootEnv(): void {
  const file = resolve(REPO_ROOT, ".env");
  if (existsSync(file)) process.loadEnvFile(file);
}
