import { readFileSync } from "node:fs";
import { repoPath } from "@lomi/test-utils";
import { describe, expect, expectTypeOf, it } from "vitest";
import { FIELDS, getFields, reviewRequestSchema, versionTextParamsSchema } from "#src/index.js";
import type { FieldName } from "#src/index.js";

describe("fields", () => {
  it("equals the assignment's fixtures/expected-fields.json exactly", () => {
    const expected: unknown = JSON.parse(readFileSync(repoPath("fixtures/expected-fields.json"), "utf8"));
    expect(FIELDS).toStrictEqual(expected);
  });

  it("returns the invoice fields in order with their types", () => {
    expect(getFields("invoice")).toEqual([
      { field: "invoice_number", type: "string" },
      { field: "issue_date", type: "date" },
      { field: "due_date", type: "date" },
      { field: "vendor_name", type: "string" },
      { field: "total_amount", type: "money" },
    ]);
  });

  it("includes median_household_income for the market report", () => {
    expect(getFields("market_report").map((f) => f.field)).toContain("median_household_income");
  });

  it("types field names and field types as literals", () => {
    expectTypeOf<FieldName<"lease">>().toEqualTypeOf<
      "tenant_name" | "monthly_rent" | "security_deposit" | "lease_start" | "term_months"
    >();
    expectTypeOf(getFields("invoice")[4]).toEqualTypeOf<{ readonly field: "total_amount"; readonly type: "money" }>();
  });
});

describe("DTOs", () => {
  it("accepts approve and correct review requests", () => {
    expect(reviewRequestSchema.parse({ action: "approve" })).toEqual({ action: "approve" });
    expect(reviewRequestSchema.parse({ action: "approve", note: " checked " })).toEqual({ action: "approve", note: "checked" });
    expect(reviewRequestSchema.safeParse({ action: "approve", note: "  " }).success).toBe(false);
    expect(reviewRequestSchema.safeParse({ action: "approve", value: "x" }).success).toBe(false);
    expect(reviewRequestSchema.parse({ action: "correct", value: " 6126.45 ", note: "typo" })).toEqual({
      action: "correct",
      value: "6126.45",
      note: "typo",
    });
  });

  it("rejects a correction without a value and unknown actions", () => {
    expect(reviewRequestSchema.safeParse({ action: "correct" }).success).toBe(false);
    expect(reviewRequestSchema.safeParse({ action: "correct", value: "  " }).success).toBe(false);
    expect(reviewRequestSchema.safeParse({ action: "reject" }).success).toBe(false);
  });

  it("coerces the version number in path params", () => {
    expect(versionTextParamsSchema.parse({ id: "doc-invoice-001", n: "2" })).toEqual({ id: "doc-invoice-001", n: 2 });
    expect(versionTextParamsSchema.safeParse({ id: "doc-invoice-001", n: "0" }).success).toBe(false);
  });
});
