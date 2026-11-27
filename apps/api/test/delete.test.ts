import { prisma } from "@lomi/db";
import { describe, expect, it } from "vitest";
import { createTestApp, INVOICE_V1, insertVersion, json } from "./helpers.js";

async function counts() {
  const [documents, versions, attempts, values, reviews] = await Promise.all([
    prisma.document.count(),
    prisma.documentVersion.count(),
    prisma.extractionAttempt.count(),
    prisma.extractedValue.count(),
    prisma.review.count(),
  ]);
  return { documents, versions, attempts, values, reviews };
}

/** Two extracted versions of doc-1 with values, attempts and reviews, plus an untouched doc-2. */
async function seedHistory() {
  const v1 = await insertVersion({ documentId: "doc-1", version: 1, values: INVOICE_V1, attempts: 1 });
  const v2 = await insertVersion({ documentId: "doc-1", version: 2, values: INVOICE_V1, attempts: 2 });
  for (const versionId of [v1.versionId, v2.versionId]) {
    await prisma.extractionAttempt.create({
      data: { versionId, attempt: 1, model: "fake", promptVersion: "test", systemPrompt: "s", prompt: "u", outcome: "succeeded" },
    });
  }
  const first = await prisma.review.create({ data: { valueId: v1.valueIds.invoice_number as string, action: "approve" } });
  await prisma.review.create({
    data: { valueId: v2.valueIds.invoice_number as string, action: "approve", carriedFromReviewId: first.id },
  });
  await prisma.review.create({
    data: { valueId: v2.valueIds.total_amount as string, action: "correct", correctedValue: "1.00", note: "typo" },
  });
  await insertVersion({ documentId: "doc-2", version: 1, values: INVOICE_V1 });
  return { v1, v2 };
}

describe("DELETE /documents/:id", () => {
  it("deletes the document with its versions, values, reviews and attempts, and leaves others alone", async () => {
    const { app } = await createTestApp();
    await seedHistory();
    expect(await counts()).toEqual({ documents: 2, versions: 3, attempts: 2, values: 15, reviews: 3 });

    const response = await app.inject({ method: "DELETE", url: "/documents/doc-1" });

    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");
    expect(await counts()).toEqual({ documents: 1, versions: 1, attempts: 0, values: 5, reviews: 0 });
    expect((await app.inject({ url: "/documents/doc-1" })).statusCode).toBe(404);
    expect(json<{ documents: { id: string }[] }>(await app.inject({ url: "/documents" })).documents.map((d) => d.id)).toEqual(["doc-2"]);
  });

  it("deletes a document whose latest version failed", async () => {
    const { app } = await createTestApp();
    await insertVersion({ documentId: "doc-1", version: 1, status: "failed", attempts: 3, lastError: "boom" });

    expect((await app.inject({ method: "DELETE", url: "/documents/doc-1" })).statusCode).toBe(204);
    expect((await counts()).documents).toBe(0);
  });

  it("returns 404 for an unknown document", async () => {
    const { app } = await createTestApp();
    await insertVersion({ documentId: "doc-1", version: 1 });

    const response = await app.inject({ method: "DELETE", url: "/documents/nope" });

    expect(response.statusCode).toBe(404);
    expect(json(response)).toEqual({ error: "not_found", message: expect.any(String) });
    expect((await counts()).documents).toBe(1);
  });

  it.each(["queued", "extracting"] as const)("returns 409 and deletes nothing while a version is %s", async (status) => {
    const { app } = await createTestApp();
    await insertVersion({ documentId: "doc-1", version: 1, values: INVOICE_V1 });
    await insertVersion({ documentId: "doc-1", version: 2, status, parsedText: null });
    const before = await counts();

    const response = await app.inject({ method: "DELETE", url: "/documents/doc-1" });

    expect(response.statusCode).toBe(409);
    expect(json(response)).toEqual({ error: "conflict", message: expect.stringContaining("Wait until extraction finishes") });
    expect(await counts()).toEqual(before);
  });
});
