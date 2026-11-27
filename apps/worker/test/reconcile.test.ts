import { prisma } from "@lomi/db";
import { enqueueExtraction } from "@lomi/queue";
import { describe, expect, it } from "vitest";
import { WORKER_LOST_ATTEMPT, WORKER_LOST_VERSION, reconcile } from "#src/reconcile.js";
import { INVOICE_V1, LEASE, MARKET_REPORT } from "./fake-outputs.js";
import {
  createTestDeps,
  getAttempts,
  getValues,
  getVersion,
  insertInvoiceV1,
  insertVersion,
  pendingJobIds,
  startReconciler,
  startWorker,
  waitForStatus,
  waitUntil,
} from "./helpers.js";

/** Puts a version into the state a killed worker leaves behind: extracting, lease expired, attempt row running. */
async function leaveAsKilledWorker(versionId: string, attempts: number, attemptBase = 0): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "DocumentVersion"
    SET status = 'extracting', attempts = ${attempts}, "attemptBase" = ${attemptBase}, "leaseUntil" = now() - interval '1 second'
    WHERE id = ${versionId}`;
  await prisma.extractionAttempt.create({
    data: { versionId, attempt: attempts, model: "fake", promptVersion: "v1", systemPrompt: "rules", prompt: "<document></document>" },
  });
}

function insertDoc(n: number): Promise<string> {
  return insertVersion({ documentId: `doc-${n}`, type: "invoice", file: "invoice-001.pdf" });
}

describe("reconcile", () => {
  it("enqueues queued versions and expired extracting versions with attempts left, once each", async () => {
    const queued = await insertDoc(1);
    const expired = await insertDoc(2);
    const live = await insertDoc(3);
    const done = await insertDoc(4);
    await leaveAsKilledWorker(expired, 1);
    await prisma.$executeRaw`
      UPDATE "DocumentVersion" SET status = 'extracting', attempts = 1, "leaseUntil" = now() + interval '60 seconds'
      WHERE id = ${live}`;
    await prisma.documentVersion.update({ where: { id: done }, data: { status: "extracted", attempts: 1 } });
    const deps = createTestDeps();

    expect(await reconcile(deps)).toEqual({ enqueued: 2, failedVersions: 0, failedAttempts: 1 });
    expect(await reconcile(deps)).toEqual({ enqueued: 2, failedVersions: 0, failedAttempts: 0 });

    expect(await pendingJobIds(deps.queue)).toEqual([queued, expired].sort());
    expect((await getVersion(live)).status).toBe("extracting");
  });

  it("fails an expired version that is out of attempts and closes its running attempt", async () => {
    const id = await insertInvoiceV1();
    await leaveAsKilledWorker(id, 3);
    const deps = createTestDeps();

    expect(await reconcile(deps)).toEqual({ enqueued: 0, failedVersions: 1, failedAttempts: 1 });

    expect(await getVersion(id)).toMatchObject({ status: "failed", attempts: 3, leaseUntil: null, lastError: WORKER_LOST_VERSION });
    expect(await getAttempts(id)).toMatchObject([{ attempt: 3, outcome: "failed", error: WORKER_LOST_ATTEMPT }]);
    expect(await pendingJobIds(deps.queue)).toEqual([]);
  });

  it("counts attempts since the last manual retry: attempt 4 of a retried version is re-enqueued, attempt 6 is failed", async () => {
    const retriedOnce = await insertDoc(1);
    const exhaustedAgain = await insertDoc(2);
    await leaveAsKilledWorker(retriedOnce, 4, 3);
    await leaveAsKilledWorker(exhaustedAgain, 6, 3);
    const deps = createTestDeps();

    expect(await reconcile(deps)).toEqual({ enqueued: 1, failedVersions: 1, failedAttempts: 2 });

    expect(await pendingJobIds(deps.queue)).toEqual([retriedOnce]);
    expect(await getVersion(retriedOnce)).toMatchObject({ status: "extracting", attempts: 4 });
    expect(await getVersion(exhaustedAgain)).toMatchObject({ status: "failed", attempts: 6, lastError: WORKER_LOST_VERSION });
  });

  it("leaves the running attempt of a live lease alone", async () => {
    const id = await insertInvoiceV1();
    await leaveAsKilledWorker(id, 1);
    await prisma.$executeRaw`UPDATE "DocumentVersion" SET "leaseUntil" = now() + interval '60 seconds' WHERE id = ${id}`;

    expect(await reconcile(createTestDeps())).toEqual({ enqueued: 0, failedVersions: 0, failedAttempts: 0 });
    expect(await getAttempts(id)).toMatchObject([{ outcome: "running" }]);
  });

  it("recovers a version left extracting with an expired lease: attempt 2 completes", async () => {
    const id = await insertInvoiceV1();
    await leaveAsKilledWorker(id, 1);
    const deps = createTestDeps({ outputs: INVOICE_V1 });

    expect(await reconcile(deps)).toEqual({ enqueued: 1, failedVersions: 0, failedAttempts: 1 });
    startWorker(deps);
    await waitForStatus(id, "extracted");

    expect(await getVersion(id)).toMatchObject({ attempts: 2, leaseUntil: null, lastError: null });
    expect((await getAttempts(id)).map((a) => [a.attempt, a.outcome, a.error])).toEqual([
      [1, "failed", WORKER_LOST_ATTEMPT],
      [2, "succeeded", null],
    ]);
    expect(await getValues(id)).toHaveLength(5);
  });

  it("rebuilds an emptied queue from Postgres on boot: every queued version is enqueued and completes", async () => {
    const ids = [
      await insertInvoiceV1(),
      await insertVersion({ documentId: "doc-lease-001", type: "lease", file: "lease-excerpt-001.pdf" }),
      await insertVersion({ documentId: "doc-report-001", type: "market_report", file: "market-report-excerpt-001.pdf" }),
    ];
    const deps = createTestDeps({ outputs: { ...INVOICE_V1, ...LEASE, ...MARKET_REPORT } });
    for (const id of ids) await enqueueExtraction(deps.queue, id);
    // What FLUSHALL does to this queue: every job is gone, Postgres still says queued.
    await deps.queue.obliterate({ force: true });
    expect(await pendingJobIds(deps.queue)).toEqual([]);

    startWorker(deps);
    startReconciler(deps);
    await waitUntil(
      "all versions are extracted",
      async () => (await prisma.documentVersion.count({ where: { status: "extracted" } })) === ids.length,
    );

    expect(await prisma.extractedValue.count()).toBe(5 + 5 + 6);
    for (const id of ids) {
      expect((await getAttempts(id)).map((a) => a.outcome)).toEqual(["succeeded"]);
    }
  });
});
