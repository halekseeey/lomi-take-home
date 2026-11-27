import { describe, expect, it } from "vitest";
import { sameValue } from "#src/index.js";

describe("sameValue", () => {
  it.each([
    ["money", "5230.29", "5230.290", true],
    ["money", "5230.29", " 5230.29 ", true],
    ["money", "5230.29", "$5,230.29", true],
    ["money", "5230", "5230.00", true],
    ["money", "5230.29", "5230.30", false],
    ["money", "-0", "0", true],
    ["number", "24", "024", true],
    ["number", "24", "24.0", true],
    ["number", "24", "25", false],
    ["percent", "4.2", "4.20", true],
    ["percent", "4.2", "4.2%", true],
    ["percent", "4.2", "4.3", false],
    // Decimals are compared exactly, not through floating point.
    ["money", "0.1", "0.10000000000000001", false],
  ] as const)("%s: %s vs %s -> %s", (type, a, b, expected) => {
    expect(sameValue(type, a, b)).toBe(expected);
    expect(sameValue(type, b, a)).toBe(expected);
  });

  it("compares dates as YYYY-MM-DD after trimming", () => {
    expect(sameValue("date", "2025-10-14", " 2025-10-14 ")).toBe(true);
    expect(sameValue("date", "2025-10-14", "2025-10-15")).toBe(false);
    expect(sameValue("date", "2025-10-14", "14 Oct 2025")).toBe(false);
  });

  it("compares strings after normalize()", () => {
    expect(sameValue("string", "Meridian  Office\nSupplies LLC", " Meridian Office Supplies LLC ")).toBe(true);
    expect(sameValue("string", "O\u2019Brien", "O'Brien")).toBe(true);
    // Case matters, as everywhere else in the app.
    expect(sameValue("string", "Meridian", "meridian")).toBe(false);
  });

  it("falls back to text comparison when a numeric value is not a number", () => {
    expect(sameValue("money", "n/a", " n/a ")).toBe(true);
    expect(sameValue("money", "n/a", "5230.29")).toBe(false);
  });
});
