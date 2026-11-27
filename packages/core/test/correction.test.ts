import { describe, expect, it } from "vitest";
import { correctionError, formatHint } from "#src/index.js";

describe("correctionError", () => {
  it.each([
    ["date", "2025-09-14", true],
    ["date", " 2025-09-14 ", true],
    ["date", "2025-09-14-", false],
    ["date", "2025-11-1300", false],
    ["date", "2025-02-30", false],
    ["money", "5230.29", true],
    ["money", "5230", true],
    ["money", "6126.4599", false],
    ["money", "5,230.29", false],
    ["percent", "4.2", true],
    ["percent", "4.2%", false],
    ["number", "24", true],
    ["number", "24x", false],
    ["string", "anything at all", true],
  ] as const)("%s %j is valid: %s", (type, value, valid) => {
    expect(correctionError(type, value) === null).toBe(valid);
  });

  it("asks for a value when blank, and gives a readable message otherwise", () => {
    expect(correctionError("date", "   ")).toBe("Enter a value");
    expect(correctionError("date", "x")).toBe("Use the format YYYY-MM-DD");
    expect(correctionError("money", "x")).toContain("Use a plain decimal like 5230.29");
  });

  it("has a hint for every type except plain strings", () => {
    expect(formatHint("date")).toBe("Format: YYYY-MM-DD");
    expect(formatHint("money")).toContain("5230.29");
    expect(formatHint("string")).toBeNull();
  });
});
