import { prisma } from "@lomi/db";
import { describe, expect, it } from "vitest";
import { createTestApp, insertVersion, json, pendingJobs } from "./helpers.js";

async function addAttempts(versionId: string, count: number): Promise<void> {
  for (let attempt = 1; attempt <= count; attempt += 1) {
    await prisma.extractionAttempt.create({
      data: {
        versionId,
        attempt,
        model: "fake",
        promptVersion: "test",
        systemPrompt: "system",
        prompt: "user",
        outcome: "failed",
        error: "boom",
      },
    });
  }
}

describe("POST /documents/:id/retry", () => {
  it("re-queues a failed latest version, keeps attempts, sets attemptBase, and enqueues one job", async () => {
    const { app, queue } = await createTestApp();
    const { versionId } = await insertVersion({
      documentId: "doc-1",
      version: 1,
      status: "failed",
      attempts: 3,
      lastError: "LLM timed out",
      parsedText: "kept text",
    });

    const response = await app.inject({ method: "POST", url: "/documents/doc-1/retry" });

    expect(response.statusCode).toBe(202);
    expect(json(response)).toEqual({ documentId: "doc-1", versionId, version: 1, status: "queued" });
    expect(await prisma.documentVersion.findUniqueOrThrow({ where: { id: versionId } })).toMatchObject({
      status: "queued",
      lastError: null,
      attempts: 3,
      attemptBase: 3,
      leaseUntil: null,
      parsedText: "kept text",
    });
    expect(await pendingJobs(queue)).toEqual([{ id: versionId, data: { versionId } }]);
  });

  it("a second click gets 409 and adds no second job", async () => {
    const { app, queue } = await createTestApp();
    await insertVersion({ documentId: "doc-1", version: 1, status: "failed", attempts: 3 });

    const responses = await Promise.all([
      app.inject({ method: "POST", url: "/documents/doc-1/retry" }),
      app.inject({ method: "POST", url: "/documents/doc-1/retry" }),
    ]);

    expect(responses.map((r) => r.statusCode).sort()).toEqual([202, 409]);
    expect(await pendingJobs(queue)).toHaveLength(1);
  });

  it("keeps attempt numbers unique: the next attempt after a retry is 4, not 1", async () => {
    const { app } = await createTestApp();
    const { versionId } = await insertVersion({ documentId: "doc-1", version: 1, status: "failed", attempts: 3 });
    await addAttempts(versionId, 3);

    await app.inject({ method: "POST", url: "/documents/doc-1/retry" });
    // The worker's claim: attempts + 1 is the number of the new attempt row.
    const [claimed] = await prisma.$queryRaw<{ attempts: number; attemptBase: number }[]>`
      UPDATE "DocumentVersion" SET status = 'extracting', attempts = attempts + 1
      WHERE id = ${versionId} AND status = 'queued' RETURNING attempts, "attemptBase"`;
    expect(claimed).toEqual({ attempts: 4, attemptBase: 3 });
    await prisma.extractionAttempt.create({
      data: { versionId, attempt: 4, model: "fake", promptVersion: "test", systemPrompt: "s", prompt: "u" },
    });

    const attempts = await prisma.extractionAttempt.findMany({ where: { versionId }, orderBy: { attempt: "asc" } });
    expect(attempts.map((a) => a.attempt)).toEqual([1, 2, 3, 4]);
  });

  it.each(["queued", "extracting", "extracted"] as const)("returns 409 when the latest version is %s", async (status) => {
    const { app, queue } = await createTestApp();
    await insertVersion({ documentId: "doc-1", version: 1, status });

    const response = await app.inject({ method: "POST", url: "/documents/doc-1/retry" });

    expect(response.statusCode).toBe(409);
    expect(json(response)).toEqual({ error: "conflict", message: expect.any(String) });
    expect(await pendingJobs(queue)).toEqual([]);
    expect((await prisma.documentVersion.findFirstOrThrow()).status).toBe(status);
  });

  it("returns 409 when only an older version failed", async () => {
    const { app } = await createTestApp();
    await insertVersion({ documentId: "doc-1", version: 1, status: "failed", attempts: 3 });
    await insertVersion({ documentId: "doc-1", version: 2, status: "queued", parsedText: null });

    const response = await app.inject({ method: "POST", url: "/documents/doc-1/retry" });

    expect(response.statusCode).toBe(409);
    expect((await prisma.documentVersion.findFirstOrThrow({ where: { version: 1 } })).status).toBe("failed");
  });

  it("returns 404 for an unknown document", async () => {
    const { app } = await createTestApp();
    const response = await app.inject({ method: "POST", url: "/documents/nope/retry" });
    expect(response.statusCode).toBe(404);
  });
});
