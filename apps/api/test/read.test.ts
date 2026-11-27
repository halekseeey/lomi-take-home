import { prisma } from "@lomi/db";
import { describe, expect, it } from "vitest";
import { createTestApp, INVOICE_V1, insertVersion, json } from "./helpers.js";

interface ReviewBody {
  id: string;
  action: string;
  correctedValue: string | null;
  note: string | null;
  carriedFromReviewId: string | null;
}

interface ValueBody {
  id: string;
  field: string;
  value: string | null;
  effectiveValue: string | null;
  carry: string;
  reviewState: string;
  review: ReviewBody | null;
  previous: { id: string; value: string | null; effectiveValue: string | null; review: ReviewBody | null } | null;
}

interface DetailBody {
  id: string;
  type: string;
  title: string;
  version: { version: number; status: string; comparedToVersion: number | null };
  values: ValueBody[];
}

/**
 * invoice-001 as the worker leaves it after v2: v1 fully reviewed (total_amount corrected with
 * a note), v2 with due_date and total_amount changed and pending, the other three carried over.
 */
async function seedInvoiceWithTwoVersions() {
  const v1 = await insertVersion({ documentId: "doc-1", version: 1, parsedText: "v1 text", values: INVOICE_V1 });
  const v1Reviews: Record<string, string> = {};
  for (const [field, valueId] of Object.entries(v1.valueIds)) {
    const correct = field === "total_amount";
    const review = await prisma.review.create({
      data: correct
        ? { valueId, action: "correct", correctedValue: "5230.30", note: "typo in the PDF" }
        : { valueId, action: "approve" },
    });
    v1Reviews[field] = review.id;
    await prisma.extractedValue.update({ where: { id: valueId }, data: { reviewState: correct ? "corrected" : "approved" } });
  }

  const changed = { due_date: "2025-11-13", total_amount: "6126.45" } as const;
  const v2 = await insertVersion({
    documentId: "doc-1",
    version: 2,
    parsedText: "v2 text",
    comparedToVersionId: v1.versionId,
    values: INVOICE_V1.map((spec) => {
      const newValue = changed[spec.field as keyof typeof changed];
      return newValue
        ? { ...spec, value: newValue, carry: "changed", previousValueId: v1.valueIds[spec.field] ?? null }
        : { ...spec, carry: "unchanged", previousValueId: v1.valueIds[spec.field] ?? null, reviewState: "carried_over" };
    }),
  });
  for (const [field, valueId] of Object.entries(v2.valueIds)) {
    if (field in changed) continue;
    await prisma.review.create({
      data: { valueId, action: "approve", carriedFromReviewId: v1Reviews[field] ?? null },
    });
  }
  return { v1, v2, v1Reviews };
}

describe("GET /documents/:id", () => {
  it("returns the latest version by default, with previous values and reviews on the changed fields", async () => {
    const { app } = await createTestApp();
    const { v1, v1Reviews } = await seedInvoiceWithTwoVersions();

    const response = await app.inject({ url: "/documents/doc-1" });

    expect(response.statusCode).toBe(200);
    const body = json<DetailBody>(response);
    expect(body).toMatchObject({ id: "doc-1", type: "invoice", title: "doc-1" });
    expect(body.version).toMatchObject({ version: 2, status: "extracted", comparedToVersion: 1 });
    expect(body.values.map((v) => v.field)).toEqual(INVOICE_V1.map((v) => v.field));

    const byField = Object.fromEntries(body.values.map((v) => [v.field, v]));
    expect(byField.due_date).toMatchObject({
      value: "2025-11-13",
      effectiveValue: "2025-11-13",
      carry: "changed",
      reviewState: "pending",
      review: null,
      previous: {
        id: v1.valueIds.due_date,
        value: "2025-10-14",
        effectiveValue: "2025-10-14",
        review: { id: v1Reviews.due_date, action: "approve" },
      },
    });
    expect(byField.total_amount).toMatchObject({
      value: "6126.45",
      carry: "changed",
      previous: {
        value: "5230.29",
        effectiveValue: "5230.30",
        review: { action: "correct", correctedValue: "5230.30", note: "typo in the PDF" },
      },
    });
    expect(byField.invoice_number).toMatchObject({
      carry: "unchanged",
      reviewState: "carried_over",
      review: { action: "approve", carriedFromReviewId: v1Reviews.invoice_number },
      previous: { id: v1.valueIds.invoice_number },
    });
    const progress = json(await app.inject({ url: "/documents/doc-1/progress" }));
    expect(progress).toEqual({ pending: 2, approved: 0, corrected: 0, carriedOver: 3, gaps: 0 });
  });

  it("?version=1 still returns v1 with its own values and reviews", async () => {
    const { app } = await createTestApp();
    const { v1, v1Reviews } = await seedInvoiceWithTwoVersions();

    const response = await app.inject({ url: "/documents/doc-1?version=1" });

    expect(response.statusCode).toBe(200);
    const body = json<DetailBody>(response);
    expect(body.version).toMatchObject({ version: 1, comparedToVersion: null });
    expect(body.values.map((v) => v.id).sort()).toEqual(Object.values(v1.valueIds).sort());
    const byField = Object.fromEntries(body.values.map((v) => [v.field, v]));
    expect(byField.due_date).toMatchObject({ value: "2025-10-14", reviewState: "approved", previous: null });
    expect(byField.total_amount).toMatchObject({
      value: "5230.29",
      effectiveValue: "5230.30",
      reviewState: "corrected",
      review: { id: v1Reviews.total_amount, action: "correct", note: "typo in the PDF" },
      previous: null,
    });
  });

  it("returns a queued version with no values yet", async () => {
    const { app } = await createTestApp();
    await insertVersion({ documentId: "doc-1", version: 1, status: "queued", parsedText: null });
    const body = json<DetailBody>(await app.inject({ url: "/documents/doc-1" }));
    expect(body.version).toMatchObject({ version: 1, status: "queued", comparedToVersion: null });
    expect(body.values).toEqual([]);
  });

  it("returns 404 for an unknown document or version, and 400 for a bad version query", async () => {
    const { app } = await createTestApp();
    await insertVersion({ documentId: "doc-1", version: 1 });
    expect((await app.inject({ url: "/documents/nope" })).statusCode).toBe(404);
    expect((await app.inject({ url: "/documents/doc-1?version=7" })).statusCode).toBe(404);
    const bad = await app.inject({ url: "/documents/doc-1?version=abc" });
    expect(bad.statusCode).toBe(400);
    expect(json(bad)).toEqual({ error: "validation_error", message: expect.stringContaining("version") });
  });
});

describe("GET /documents/:id/versions/:n/text", () => {
  it("returns the parsed text of the requested version", async () => {
    const { app } = await createTestApp();
    await seedInvoiceWithTwoVersions();
    expect(json(await app.inject({ url: "/documents/doc-1/versions/1/text" }))).toEqual({ version: 1, text: "v1 text" });
    expect(json(await app.inject({ url: "/documents/doc-1/versions/2/text" }))).toEqual({ version: 2, text: "v2 text" });
  });

  it("returns null text before the version is parsed, 404 for a missing version, 400 for a bad number", async () => {
    const { app } = await createTestApp();
    await insertVersion({ documentId: "doc-1", version: 1, status: "queued", parsedText: null });
    expect(json(await app.inject({ url: "/documents/doc-1/versions/1/text" }))).toEqual({ version: 1, text: null });
    expect((await app.inject({ url: "/documents/doc-1/versions/2/text" })).statusCode).toBe(404);
    expect((await app.inject({ url: "/documents/doc-1/versions/0/text" })).statusCode).toBe(400);
    expect((await app.inject({ url: "/documents/doc-1/versions/x/text" })).statusCode).toBe(400);
  });
});

describe("GET /documents and /documents/:id/versions", () => {
  it("lists documents with their latest version and the progress of the latest extracted one", async () => {
    const { app } = await createTestApp();
    await seedInvoiceWithTwoVersions();
    await insertVersion({ documentId: "doc-2", version: 1, type: "lease", status: "queued", parsedText: null });

    const response = await app.inject({ url: "/documents" });

    expect(response.statusCode).toBe(200);
    const { documents } = json<{ documents: { id: string; type: string; latestVersion: { version: number; status: string }; progress: unknown }[] }>(response);
    const byId = Object.fromEntries(documents.map((d) => [d.id, d]));
    expect(byId["doc-1"]).toMatchObject({
      type: "invoice",
      latestVersion: { version: 2, status: "extracted" },
      progress: { pending: 2, approved: 0, corrected: 0, carriedOver: 3, gaps: 0 },
    });
    expect(byId["doc-2"]).toMatchObject({ type: "lease", latestVersion: { version: 1, status: "queued" }, progress: null });
  });

  it("progress follows the latest extracted version while a newer one is extracting", async () => {
    const { app } = await createTestApp();
    await insertVersion({ documentId: "doc-1", version: 1, values: INVOICE_V1 });
    await insertVersion({ documentId: "doc-1", version: 2, status: "extracting", parsedText: null });
    const { documents } = json<{ documents: { latestVersion: { version: number }; progress: { pending: number } }[] }>(
      await app.inject({ url: "/documents" }),
    );
    expect(documents[0]).toMatchObject({ latestVersion: { version: 2 }, progress: { pending: 5 } });
  });

  it("lists the versions of a document in order, without file contents", async () => {
    const { app } = await createTestApp();
    await seedInvoiceWithTwoVersions();
    const response = await app.inject({ url: "/documents/doc-1/versions" });
    const { versions } = json<{ versions: Record<string, unknown>[] }>(response);
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
    expect(versions[0]).toEqual({
      id: expect.any(String),
      version: 1,
      status: "extracted",
      attempts: 0,
      lastError: null,
      fileName: "doc-1-v1.pdf",
      createdAt: expect.stringMatching(/Z$/),
    });
    expect((await app.inject({ url: "/documents/nope/versions" })).statusCode).toBe(404);
  });
});
