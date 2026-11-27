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
