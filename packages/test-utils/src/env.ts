import { existsSync } from "node:fs";
import { repoPath } from "./repo-root.js";

/**
 * Loads the repo-root .env into process.env if the file exists. Variables that are already set
 * win, so CI and Docker environments are never overridden.
 */
export function loadRepoEnv(): void {
  const file = repoPath(".env");
  if (existsSync(file)) process.loadEnvFile(file);
}
