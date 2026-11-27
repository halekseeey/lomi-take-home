import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");

describe("pointer cursor rule", () => {
  it("is one base-layer rule covering every interactive element, with not-allowed for disabled ones", () => {
    const base = css.slice(css.indexOf("@layer base"));
    const pointer = /([^{}]+)\{\s*cursor: pointer;\s*\}/.exec(base);
    expect(pointer).not.toBeNull();
    for (const selector of ["button:not(:disabled)", '[role="button"]', "a[href]", "select:not(:disabled)", "summary", "label[for]", '[role="option"]']) {
      expect(pointer?.[1]).toContain(selector);
    }
    expect(base).toMatch(/:disabled,[^{}]*\[aria-disabled="true"\][^{}]*\{\s*cursor: not-allowed;/);
    // Components must not set cursors themselves; they would override the rule.
    expect(css.match(/cursor: pointer/g)).toHaveLength(1);
  });
});
