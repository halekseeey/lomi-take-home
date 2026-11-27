import { readFileSync } from "node:fs";
import { repoPath } from "@lomi/test-utils";

/** Names of the committed fixture texts, one per PDF in fixtures/documents. */
export type FixtureName =
  | "invoice-001"
  | "invoice-001.v2"
  | "lease-excerpt-001"
  | "market-report-excerpt-001";

/** Parsed text of a fixture PDF, written by `pnpm --filter @lomi/extraction fixtures:text`. */
export function fixtureText(name: FixtureName): string {
  return readFileSync(repoPath("packages/core/test/fixtures", `${name}.txt`), "utf8");
}
