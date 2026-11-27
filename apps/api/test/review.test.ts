import { prisma } from "@lomi/db";
import { describe, expect, it } from "vitest";
import { createTestApp, INVOICE_V1, insertVersion, json, type ValueSpec } from "./helpers.js";

const WITH_GAP: readonly ValueSpec[] = INVOICE_V1.map((v) =>
  v.field === "vendor_name" ? { ...v, value: null, evidence: null, gapReason: "not found in document" } : v,
);

interface ProgressBody {
  pending: number;
  approved: number;
  corrected: number;
  carriedOver: number;
  gaps: number;
}

describe("POST /values/:id/review", () => {
  it("approve and correct update the review state and the progress counts", async () => {
    const { app } = await createTestApp();
    const { valueIds } = await insertVersion({ documentId: "doc-1", version: 1, values: WITH_GAP });
    const progress = async () => json<ProgressBody>(await app.inject({ url: "/documents/doc-1/progress" }));
    const review = (field: string, payload: object) =>
      app.inject({ method: "POST", url: `/values/${valueIds[field]}/review`, payload });

    expect(await progress()).toEqual({ pending: 4, approved: 0, corrected: 0, carriedOver: 0, gaps: 1 });

    const approved = await review("invoice_number", { action: "approve" });
    expect(approved.statusCode).toBe(200);
    expect(json(approved)).toMatchObject({
      valueId: valueIds.invoice_number,
      reviewState: "approved",
      review: { action: "approve", correctedValue: null, note: null, carriedFromReviewId: null },
    });
    expect(await progress()).toEqual({ pending: 3, approved: 1, corrected: 0, carriedOver: 0, gaps: 1 });

    const corrected = await review("total_amount", { action: "correct", value: "5230.30", note: "typo in the PDF" });
    expect(json(corrected)).toMatchObject({
      reviewState: "corrected",
      review: { action: "correct", correctedValue: "5230.30", note: "typo in the PDF" },
    });
    expect(await progress()).toEqual({ pending: 2, approved: 1, corrected: 1, carriedOver: 0, gaps: 1 });

    // Approving a gap confirms that the field is missing.
    expect((await review("vendor_name", { action: "approve" })).statusCode).toBe(200);
    expect(await progress()).toEqual({ pending: 2, approved: 2, corrected: 1, carriedOver: 0, gaps: 0 });

    const detail = json<{ values: { field: string; value: string | null; effectiveValue: string | null }[] }>(
      await app.inject({ url: "/documents/doc-1" }),
    );
    const total = detail.values.find((v) => v.field === "total_amount");
    expect(total).toMatchObject({ value: "5230.29", effectiveValue: "5230.30" });
    expect(await prisma.review.count()).toBe(3);
  });

  describe("a correction that equals the extracted value", () => {
    async function setup(values: readonly ValueSpec[] = INVOICE_V1) {
      const { app } = await createTestApp();
      const { valueIds } = await insertVersion({ documentId: "doc-1", version: 1, values });
      const review = (field: string, payload: object) =>
        app.inject({ method: "POST", url: `/values/${valueIds[field]}/review`, payload });
      const value = async (field: string) =>
        json<{ values: { field: string; reviewState: string; effectiveValue: string | null; review: { action: string; note: string | null; correctedValue: string | null } | null }[] }>(
          await app.inject({ url: "/documents/doc-1" }),
        ).values.find((v) => v.field === field);
      return { review, value };
    }

    it("is stored as an approve with its note", async () => {
      const { review, value } = await setup();
      const response = await review("vendor_name", { action: "correct", value: " Meridian  Office Supplies LLC ", note: "checked the PDF" });

      expect(response.statusCode).toBe(200);
      expect(json(response)).toMatchObject({
        reviewState: "approved",
        review: { action: "approve", correctedValue: null, note: "checked the PDF" },
      });
      expect(await value("vendor_name")).toMatchObject({ reviewState: "approved", effectiveValue: "Meridian Office Supplies LLC" });
      expect(await prisma.review.findMany({ select: { action: true, correctedValue: true } })).toEqual([
        { action: "approve", correctedValue: null },
      ]);
    });

    it.each(["05230.29", "5230.29 ", "005230.29"])("counts the equivalent money format %s as the same", async (typed) => {
      const { review, value } = await setup();
      const response = await review("total_amount", { action: "correct", value: typed });
      expect(json(response)).toMatchObject({ reviewState: "approved", review: { action: "approve", correctedValue: null, note: null } });
      expect(await value("total_amount")).toMatchObject({ effectiveValue: "5230.29" });
    });

    it("makes a value approved again, with the original effective value, after an earlier correction", async () => {
      const { review, value } = await setup();
      await review("total_amount", { action: "correct", value: "5230.30", note: "typo" });
      expect(await value("total_amount")).toMatchObject({ reviewState: "corrected", effectiveValue: "5230.30" });

      const back = await review("total_amount", { action: "correct", value: "5230.29", note: "it was right" });

      expect(json(back)).toMatchObject({ reviewState: "approved", review: { action: "approve", note: "it was right" } });
      expect(await value("total_amount")).toMatchObject({
        reviewState: "approved",
        effectiveValue: "5230.29",
        review: { action: "approve", note: "it was right", correctedValue: null },
      });
      // History is append-only: both reviews are kept.
      expect(await prisma.review.count()).toBe(2);
    });

    it("is always a correction for a gap, because there is nothing extracted to equal", async () => {
      const { review, value } = await setup(WITH_GAP);
      const response = await review("vendor_name", { action: "correct", value: "Meridian Office Supplies LLC" });
      expect(json(response)).toMatchObject({ reviewState: "corrected", review: { action: "correct" } });
      expect(await value("vendor_name")).toMatchObject({ reviewState: "corrected", effectiveValue: "Meridian Office Supplies LLC" });
    });

    it("stays a correction when the value differs", async () => {
      const { review } = await setup();
      expect(json(await review("total_amount", { action: "correct", value: "5230.2" }))).toMatchObject({ reviewState: "corrected" });
    });
  });

  describe("a corrected value must have the field type's format", () => {
    const TYPED: readonly ValueSpec[] = [
      { field: "a_date", fieldType: "date", value: "2025-09-14", evidence: "Date: 2025-09-14" },
      { field: "an_amount", fieldType: "money", value: "6126.45", evidence: "Total: 6126.45" },
      { field: "a_percent", fieldType: "percent", value: "4.2", evidence: "Rate: 4.2%" },
      { field: "a_number", fieldType: "number", value: "24", evidence: "Units: 24" },
      { field: "a_name", fieldType: "string", value: "Meridian", evidence: "Name: Meridian" },
    ];

    const invalid: [string, string, string][] = [
      ["a_date", "2025-09-14-", "Use the format YYYY-MM-DD"],
      ["a_date", "2025-11-1300", "Use the format YYYY-MM-DD"],
      ["a_date", "2025-02-30", "Use the format YYYY-MM-DD"],
      ["a_date", "14 Oct 2025", "Use the format YYYY-MM-DD"],
      ["an_amount", "6126.4599", "Use a plain decimal like 5230.29"],
      ["an_amount", "$6,126.45", "Use a plain decimal like 5230.29"],
      ["an_amount", "abc", "Use a plain decimal like 5230.29"],
      ["a_percent", "4.2%", "Use a plain decimal like 4.2"],
      ["a_percent", "4,2", "Use a plain decimal like 4.2"],
      ["a_number", "24 units", "Use a plain number like 24"],
      ["a_number", "1e3", "Use a plain number like 24"],
    ];

    it.each(invalid)("rejects %s = %j with 400 and writes nothing", async (field, value, message) => {
      const { app } = await createTestApp();
      const { valueIds } = await insertVersion({ documentId: "doc-1", version: 1, values: TYPED });
      const response = await app.inject({
        method: "POST",
        url: `/values/${valueIds[field]}/review`,
        payload: { action: "correct", value },
      });
      expect(response.statusCode).toBe(400);
      expect(json(response)).toEqual({ error: "validation_error", message: expect.stringContaining(message) });
      expect(await prisma.review.count()).toBe(0);
      expect(await prisma.extractedValue.count({ where: { reviewState: "pending" } })).toBe(5);
    });

    const valid: [string, string][] = [
      ["a_date", "2025-11-14"],
      ["a_date", " 2025-11-14 "],
      ["an_amount", "6126.54"],
      ["an_amount", "6126"],
      ["a_percent", "4.35"],
      ["a_number", "25"],
      ["a_name", "Anything goes, even $ and %"],
    ];

    it.each(valid)("accepts %s = %j as a correction", async (field, value) => {
      const { app } = await createTestApp();
      const { valueIds } = await insertVersion({ documentId: "doc-1", version: 1, values: TYPED });
      const response = await app.inject({
        method: "POST",
        url: `/values/${valueIds[field]}/review`,
        payload: { action: "correct", value },
      });
      expect(response.statusCode).toBe(200);
      expect(json(response)).toMatchObject({ reviewState: "corrected", review: { correctedValue: value.trim() } });
    });

    it("validates a value typed into a gap as well", async () => {
      const { app } = await createTestApp();
      const gap: ValueSpec = { field: "a_date", fieldType: "date", value: null, evidence: null, gapReason: "not found" };
      const { valueIds } = await insertVersion({ documentId: "doc-1", version: 1, values: [gap] });
      const url = `/values/${valueIds.a_date}/review`;
      expect((await app.inject({ method: "POST", url, payload: { action: "correct", value: "soon" } })).statusCode).toBe(400);
      expect((await app.inject({ method: "POST", url, payload: { action: "correct", value: "2025-12-01" } })).statusCode).toBe(200);
    });
  });

  it("approve accepts an optional note", async () => {
    const { app } = await createTestApp();
    const { valueIds } = await insertVersion({ documentId: "doc-1", version: 1, values: INVOICE_V1 });
    const response = await app.inject({
      method: "POST",
      url: `/values/${valueIds.invoice_number}/review`,
      payload: { action: "approve", note: "matches the purchase order" },
    });
    expect(response.statusCode).toBe(200);
    expect(json(response)).toMatchObject({
      reviewState: "approved",
      review: { action: "approve", correctedValue: null, note: "matches the purchase order" },
    });
  });

  it("a gap can be corrected with a typed-in value", async () => {
    const { app } = await createTestApp();
    const { valueIds } = await insertVersion({ documentId: "doc-1", version: 1, values: WITH_GAP });
    const response = await app.inject({
      method: "POST",
      url: `/values/${valueIds.vendor_name}/review`,
      payload: { action: "correct", value: "Meridian Office Supplies LLC" },
    });
    expect(response.statusCode).toBe(200);
    const detail = json<{ values: { field: string; value: string | null; effectiveValue: string | null }[] }>(
      await app.inject({ url: "/documents/doc-1" }),
    );
    expect(detail.values.find((v) => v.field === "vendor_name")).toMatchObject({
      value: null,
      effectiveValue: "Meridian Office Supplies LLC",
    });
  });

  it.each([
    ["correct without a value", { action: "correct" }],
    ["correct with a blank value", { action: "correct", value: "   " }],
    ["an unknown action", { action: "reject" }],
    ["approve with extra keys", { action: "approve", value: "x" }],
    ["approve with an unknown key next to a note", { action: "approve", note: "ok", extra: true }],
    ["approve with a blank note", { action: "approve", note: "  " }],
    ["an empty body", {}],
  ])("returns 400 for %s and writes nothing", async (_name, payload) => {
    const { app } = await createTestApp();
    const { valueIds } = await insertVersion({ documentId: "doc-1", version: 1, values: INVOICE_V1 });

    const response = await app.inject({ method: "POST", url: `/values/${valueIds.invoice_number}/review`, payload });

    expect(response.statusCode).toBe(400);
    expect(json(response)).toEqual({ error: "validation_error", message: expect.any(String) });
    expect(await prisma.review.count()).toBe(0);
  });

  it("returns 404 for an unknown value", async () => {
    const { app } = await createTestApp();
    const response = await app.inject({ method: "POST", url: "/values/nope/review", payload: { action: "approve" } });
    expect(response.statusCode).toBe(404);
    expect(json(response)).toEqual({ error: "not_found", message: expect.any(String) });
  });

  it("returns 409 for a value of an older version once a newer one is extracted", async () => {
    const { app } = await createTestApp();
    const v1 = await insertVersion({ documentId: "doc-1", version: 1, values: INVOICE_V1 });
    const v2 = await insertVersion({ documentId: "doc-1", version: 2, values: INVOICE_V1, comparedToVersionId: v1.versionId });

    const stale = await app.inject({
      method: "POST",
      url: `/values/${v1.valueIds.invoice_number}/review`,
      payload: { action: "approve" },
    });
    expect(stale.statusCode).toBe(409);
    expect(json(stale)).toEqual({ error: "conflict", message: expect.any(String) });
    expect(await prisma.review.count()).toBe(0);

    const current = await app.inject({
      method: "POST",
      url: `/values/${v2.valueIds.invoice_number}/review`,
      payload: { action: "approve" },
    });
    expect(current.statusCode).toBe(200);
  });

  it.each(["queued", "extracting"] as const)("allows a review on v1 while v2 is %s", async (status) => {
    const { app } = await createTestApp();
    const v1 = await insertVersion({ documentId: "doc-1", version: 1, values: INVOICE_V1 });
    await insertVersion({ documentId: "doc-1", version: 2, status, parsedText: null });

    const response = await app.inject({
      method: "POST",
      url: `/values/${v1.valueIds.due_date}/review`,
      payload: { action: "correct", value: "2025-10-15", note: "per email" },
    });

    expect(response.statusCode).toBe(200);
    expect(json(response)).toMatchObject({ reviewState: "corrected" });
  });
});
