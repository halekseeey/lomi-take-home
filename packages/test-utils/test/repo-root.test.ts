import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { repoPath, repoRoot } from "#src/index.js";

describe("repoRoot", () => {
  it("points at the directory that holds pnpm-workspace.yaml", () => {
    expect(existsSync(repoPath("pnpm-workspace.yaml"))).toBe(true);
    expect(repoPath()).toBe(repoRoot);
  });

  it("joins segments under the root", () => {
    expect(repoPath("fixtures", "expected-fields.json")).toBe(`${repoRoot}/fixtures/expected-fields.json`);
  });
});
