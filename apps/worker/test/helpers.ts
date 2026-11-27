import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import {
  prisma,
  type DocumentType,
  type DocumentVersion,
  type ExtractedValue,
  type ExtractionAttempt,
  type Review,
  type VersionStatus,
} from "@lomi/db";
import { FakeLlm, type FakeLlmOptions } from "@lomi/extraction";
import { createQueue, type ExtractionQueue } from "@lomi/queue";
import { removeTestQueue, repoPath, testQueueName, testRedisUrl } from "@lomi/test-utils";
import type { WorkerConfig, WorkerDeps } from "#src/deps.js";
import { createExtractionWorker } from "#src/extraction-worker.js";
import { startReconcileLoop } from "#src/reconcile.js";

/** Short timings so retries, heartbeats and reconciler runs happen within a test. */
export const TEST_CONFIG: WorkerConfig = { heartbeatMs: 50, retryDelaysMs: [50, 100], reconcileIntervalMs: 100 };

/** Worker dependencies with a FakeLlm, typed as such so tests can reconfigure it. */
export type TestDeps = WorkerDeps & { llm: FakeLlm };

const cleanups: (() => Promise<void>)[] = [];

/** Runs registered cleanups, newest first: workers and loops stop before their queue is removed. */
export async function runCleanups(): Promise<void> {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
}

/** Deps on a queue of this test's own, removed after the test. */
export function createTestDeps(llm: FakeLlmOptions | FakeLlm = {}, config: Partial<WorkerConfig> = {}): TestDeps {
  const queue = createQueue(testRedisUrl(), testQueueName());
  cleanups.push(() => removeTestQueue(queue));
  return {
    prisma,
    queue,
    llm: llm instanceof FakeLlm ? llm : new FakeLlm(llm),
    config: { ...TEST_CONFIG, ...config },
  };
}

/** A real BullMQ worker on the deps' queue, closed after the test. */
export function startWorker(deps: WorkerDeps): void {
  const worker = createExtractionWorker(deps, testRedisUrl(), 2);
  worker.on("error", (error) => console.error("test worker error", error));
  cleanups.push(() => worker.close());
}

/** The reconciler loop, stopped after the test. */
export function startReconciler(deps: WorkerDeps): void {
  cleanups.push(startReconcileLoop(deps));
}

interface VersionSpec {
  documentId: string;
  type: DocumentType;
  version?: number;
  /** File name in fixtures/documents. */
  file: string;
}

/** Inserts a queued version of a fixture PDF, as an upload does, and returns its id. */
export async function insertVersion({ documentId, type, version = 1, file }: VersionSpec): Promise<string> {
  const pdf = await readFile(repoPath("fixtures/documents", file));
  await prisma.document.upsert({
    where: { id: documentId },
    create: { id: documentId, type, title: documentId },
    update: {},
  });
  const row = await prisma.documentVersion.create({
    data: {
      documentId,
      version,
      fileName: file,
      fileSha256: createHash("sha256").update(pdf).digest("hex"),
      pdf,
      status: "queued",
    },
  });
  return row.id;
}

/** invoice-001 v1, the version most tests extract. */
export function insertInvoiceV1(): Promise<string> {
  return insertVersion({ documentId: "doc-invoice-001", type: "invoice", file: "invoice-001.pdf" });
}

/** Polls until `check` is true; fails with `what` after `timeoutMs`. */
export async function waitUntil(what: string, check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting until ${what}`);
    await sleep(20);
  }
}

/** Waits until the version has the given status. */
export function waitForStatus(versionId: string, status: VersionStatus): Promise<void> {
  return waitUntil(`version ${versionId} is ${status}`, async () => (await getVersion(versionId)).status === status);
}

/** Waits until the attempt row of `attempt` exists: the worker is past parsing, inside the LLM call. */
export function waitForAttemptRow(versionId: string, attempt = 1): Promise<void> {
  return waitUntil(
    `attempt ${attempt} of ${versionId} has started`,
    async () => (await prisma.extractionAttempt.count({ where: { versionId, attempt } })) === 1,
  );
}

export async function getVersion(versionId: string): Promise<DocumentVersion> {
  return prisma.documentVersion.findUniqueOrThrow({ where: { id: versionId } });
}

export async function getAttempts(versionId: string): Promise<ExtractionAttempt[]> {
  return prisma.extractionAttempt.findMany({ where: { versionId }, orderBy: { attempt: "asc" } });
}

/** Values of a version by field name, each with its reviews, oldest first. */
export async function getValues(versionId: string): Promise<(ExtractedValue & { reviews: Review[] })[]> {
  return prisma.extractedValue.findMany({
    where: { versionId },
    orderBy: { field: "asc" },
    include: { reviews: { orderBy: { createdAt: "asc" } } },
  });
}

/** Sets the lease into the past, as if the worker holding it had stopped heartbeating. */
export async function expireLease(versionId: string): Promise<void> {
  await prisma.$executeRaw`UPDATE "DocumentVersion" SET "leaseUntil" = now() - interval '1 second' WHERE id = ${versionId}`;
}

/** What POST /documents/:id/retry does to a failed version: queued again, attempt count kept. */
export async function retryFailedVersion(versionId: string): Promise<void> {
  const count = await prisma.$executeRaw`
    UPDATE "DocumentVersion" SET status = 'queued', "lastError" = NULL, "attemptBase" = attempts
    WHERE id = ${versionId} AND status = 'failed'`;
  if (count !== 1) throw new Error(`version ${versionId} is not failed`);
}

/** Seconds until the lease expires, by the database clock. */
export async function leaseSecondsLeft(versionId: string): Promise<number> {
  const [row] = await prisma.$queryRaw<{ seconds: number }[]>`
    SELECT EXTRACT(EPOCH FROM ("leaseUntil" - now()))::float8 AS seconds FROM "DocumentVersion" WHERE id = ${versionId}`;
  return row?.seconds ?? Number.NaN;
}

/** Ids of the jobs waiting or delayed on the queue, sorted. */
export async function pendingJobIds(queue: ExtractionQueue): Promise<string[]> {
  const jobs = await queue.getJobs(["waiting", "delayed", "prioritized"]);
  return jobs.map((job) => job.id ?? "").sort();
}

/**
 * Reviews every value of a version as the review endpoint does: approves it, or corrects it
 * where `corrections` names the field. Returns the review id per field.
 */
export async function reviewAll(
  versionId: string,
  corrections: Readonly<Record<string, { value: string; note: string }>> = {},
): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const value of await getValues(versionId)) {
    const correction = corrections[value.field];
    const review = await prisma.review.create({
      data: correction
        ? { valueId: value.id, action: "correct", correctedValue: correction.value, note: correction.note }
        : { valueId: value.id, action: "approve" },
    });
    await prisma.extractedValue.update({
      where: { id: value.id },
      data: { reviewState: correction ? "corrected" : "approved" },
    });
    ids[value.field] = review.id;
  }
  return ids;
}
