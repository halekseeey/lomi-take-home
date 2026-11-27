import { prisma } from "@lomi/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTestApp,
  fixturePdf,
  insertVersion,
  json,
  multipart,
  pendingJobs,
  uploadDocument,
  uploadVersion,
} from "./helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /documents", () => {
  it("returns 202 fast, queues the version with exactly one { versionId } job, and never calls the LLM", async () => {
    const { app, queue } = await createTestApp();
    await queue.waitUntilReady();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const pdf = await fixturePdf("invoice-001.pdf");

    const started = performance.now();
    const response = await uploadDocument(app, { data: pdf, fileName: "invoice-001.pdf" });
    const elapsedMs = performance.now() - started;

    expect(response.statusCode).toBe(202);
    expect(elapsedMs).toBeLessThan(1000);
    const body = json<{ documentId: string; versionId: string; version: number; status: string }>(response);
    expect(body).toEqual({ documentId: expect.any(String), versionId: expect.any(String), version: 1, status: "queued" });

    const version = await prisma.documentVersion.findUniqueOrThrow({ where: { id: body.versionId } });
    expect(version).toMatchObject({ documentId: body.documentId, version: 1, status: "queued", attempts: 0 });
    // The request stores the bytes only: no parsing, so no parsed text, and no extraction attempt.
    expect(version.parsedText).toBeNull();
    expect(Buffer.from(version.pdf).equals(pdf)).toBe(true);
    expect(await prisma.extractionAttempt.count()).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();

    const document = await prisma.document.findUniqueOrThrow({ where: { id: body.documentId } });
    expect(document).toMatchObject({ type: "invoice", title: "invoice-001" });
    expect(await pendingJobs(queue)).toEqual([{ id: body.versionId, data: { versionId: body.versionId } }]);
  });

  it("uses the title field when given", async () => {
    const { app } = await createTestApp();
    const pdf = await fixturePdf("invoice-001.pdf");
    const response = await uploadDocument(app, { data: pdf }, { type: "invoice", title: "  September invoice " });
    const { documentId } = json<{ documentId: string }>(response);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: documentId } })).title).toBe("September invoice");
  });

  it("rejects a file that is not a PDF", async () => {
    const { app, queue } = await createTestApp();
    const response = await uploadDocument(app, { data: Buffer.from("just text"), contentType: "text/plain" });

    expect(response.statusCode).toBe(400);
    expect(json(response)).toEqual({ error: "validation_error", message: expect.stringContaining("application/pdf") });
    expect(await prisma.document.count()).toBe(0);
    expect(await pendingJobs(queue)).toEqual([]);
  });

  it("rejects a fake PDF: application/pdf with the wrong magic bytes", async () => {
    const { app } = await createTestApp();
    const response = await uploadDocument(app, { data: Buffer.from("<html>not a pdf</html>") });

    expect(response.statusCode).toBe(400);
    expect(json(response)).toEqual({ error: "validation_error", message: expect.stringContaining("%PDF-") });
    expect(await prisma.document.count()).toBe(0);
  });

  it("rejects a file over 10 MB with 413", async () => {
    const { app, queue } = await createTestApp();
    const data = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(10 * 1024 * 1024)]);
    const response = await uploadDocument(app, { data });

    expect(response.statusCode).toBe(413);
    expect(json(response)).toEqual({ error: "payload_too_large", message: expect.any(String) });
    expect(await prisma.document.count()).toBe(0);
    expect(await pendingJobs(queue)).toEqual([]);
  });

  it("accepts a file of exactly 10 MB", async () => {
    const { app } = await createTestApp();
    const header = Buffer.from("%PDF-1.4\n");
    const data = Buffer.concat([header, Buffer.alloc(10 * 1024 * 1024 - header.length)]);
    expect((await uploadDocument(app, { data })).statusCode).toBe(202);
  });

  it.each([
    ["a missing type", {}],
    ["an unknown type", { type: "contract" }],
  ])("rejects %s with 400", async (_name, fields) => {
    const { app } = await createTestApp();
    const response = await uploadDocument(app, { data: await fixturePdf("invoice-001.pdf") }, fields);
    expect(response.statusCode).toBe(400);
    expect(json(response)).toEqual({ error: "validation_error", message: expect.stringContaining("type") });
  });

  it("rejects a request without a file and a request that is not multipart", async () => {
    const { app } = await createTestApp();
    const noFile = await app.inject({ method: "POST", url: "/documents", ...multipart({ type: "invoice" }) });
    expect(noFile.statusCode).toBe(400);
    const notMultipart = await app.inject({ method: "POST", url: "/documents", payload: { type: "invoice" } });
    expect(notMultipart.statusCode).toBe(400);
    expect(json(notMultipart)).toEqual({ error: "validation_error", message: expect.any(String) });
  });

  it("still returns 202 when Redis is unreachable; the version waits as queued in Postgres", async () => {
    const { app } = await createTestApp({ redisUrl: "redis://127.0.0.1:1", config: { dependencyTimeoutMs: 300 } });
    const response = await uploadDocument(app, { data: await fixturePdf("invoice-001.pdf") });

    expect(response.statusCode).toBe(202);
    const { versionId } = json<{ versionId: string }>(response);
    expect((await prisma.documentVersion.findUniqueOrThrow({ where: { id: versionId } })).status).toBe("queued");
  });
});

describe("POST /documents/:id/versions", () => {
  it("returns the existing version with 200 for the same file, and adds no second job", async () => {
    const { app, queue } = await createTestApp();
    const pdf = await fixturePdf("invoice-001.pdf");
    const first = json<{ documentId: string; versionId: string }>(await uploadDocument(app, { data: pdf }));

    const again = await uploadVersion(app, first.documentId, { data: pdf });

    expect(again.statusCode).toBe(200);
    expect(json(again)).toEqual({ documentId: first.documentId, versionId: first.versionId, version: 1, status: "queued" });
    expect(await prisma.documentVersion.count()).toBe(1);
    expect(await pendingJobs(queue)).toEqual([{ id: first.versionId, data: { versionId: first.versionId } }]);
  });

  it("creates version 2 for a different file and enqueues it", async () => {
    const { app, queue } = await createTestApp();
    const first = json<{ documentId: string }>(await uploadDocument(app, { data: await fixturePdf("invoice-001.pdf") }));

    const second = await uploadVersion(app, first.documentId, { data: await fixturePdf("invoice-001.v2.pdf") });

    expect(second.statusCode).toBe(202);
    const body = json<{ versionId: string }>(second);
    expect(body).toMatchObject({ documentId: first.documentId, version: 2, status: "queued" });
    expect((await pendingJobs(queue)).map((job) => job.id)).toContain(body.versionId);
    expect(await pendingJobs(queue)).toHaveLength(2);
  });

  it("two concurrent uploads of the same new file create one version", async () => {
    const { app } = await createTestApp();
    const first = json<{ documentId: string }>(await uploadDocument(app, { data: await fixturePdf("invoice-001.pdf") }));
    const v2 = await fixturePdf("invoice-001.v2.pdf");

    const responses = await Promise.all([
      uploadVersion(app, first.documentId, { data: v2 }),
      uploadVersion(app, first.documentId, { data: v2 }),
    ]);

    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 202]);
    expect(await prisma.documentVersion.count({ where: { documentId: first.documentId } })).toBe(2);
  });

  it("accepts a new version while the previous one is extracting, as queued", async () => {
    const { app, queue } = await createTestApp();
    const { versionId: v1 } = await insertVersion({ documentId: "doc-1", version: 1, status: "extracting" });

    const response = await uploadVersion(app, "doc-1", { data: await fixturePdf("invoice-001.v2.pdf") });

    expect(response.statusCode).toBe(202);
    const body = json<{ versionId: string }>(response);
    expect(body).toMatchObject({ documentId: "doc-1", version: 2, status: "queued" });
    expect((await prisma.documentVersion.findUniqueOrThrow({ where: { id: v1 } })).status).toBe("extracting");
    expect(await pendingJobs(queue)).toEqual([{ id: body.versionId, data: { versionId: body.versionId } }]);
  });

  it("returns 404 for an unknown document and 400 for a bad file", async () => {
    const { app } = await createTestApp();
    const pdf = await fixturePdf("invoice-001.pdf");
    const missing = await uploadVersion(app, "nope", { data: pdf });
    expect(missing.statusCode).toBe(404);
    expect(json(missing)).toEqual({ error: "not_found", message: expect.any(String) });

    await insertVersion({ documentId: "doc-1", version: 1 });
    const fake = await uploadVersion(app, "doc-1", { data: Buffer.from("nope") });
    expect(fake.statusCode).toBe(400);
  });
});
