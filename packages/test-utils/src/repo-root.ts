import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Absolute path of the repository root. Resolved from this module's real location
 * (packages/test-utils/src or dist), so it holds wherever the importing test runs from.
 */
export const repoRoot = resolve(fileURLToPath(import.meta.url), "../../../..");

/** Absolute path of a file or directory given relative to the repository root. */
export function repoPath(...segments: string[]): string {
  return resolve(repoRoot, ...segments);
}
