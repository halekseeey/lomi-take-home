import { readFile } from "node:fs/promises";
import { prisma, type CarryKind, type DocumentType, type ReviewState, type VersionStatus } from "@lomi/db";
import { createQueue, type ExtractionQueue } from "@lomi/queue";
import { removeTestQueue, repoPath, testQueueName, testRedisUrl } from "@lomi/test-utils";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import type { ApiConfig } from "#src/deps.js";
import { buildServer } from "#src/server.js";

const cleanups: (() => Promise<void>)[] = [];

/** Runs registered cleanups, newest first. */
export async function runCleanups(): Promise<void> {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
}

/** Registers a cleanup to run after the current test. */
export function onCleanup(cleanup: () => Promise<void>): void {
  cleanups.push(cleanup);
}

export interface TestApp {
  app: FastifyInstance;
  queue: ExtractionQueue;
}

/**
 * The API on a queue of this test's own, closed after the test. Pass `redisUrl` to point the
 * queue somewhere else, for example at a port nothing listens on.
 */
export async function createTestApp(options: { redisUrl?: string; config?: Partial<ApiConfig> } = {}): Promise<TestApp> {
  const queue = createQueue(options.redisUrl ?? testRedisUrl(), testQueueName());
  const app = await buildServer({ prisma, queue }, { logger: false, dependencyTimeoutMs: 500, ...options.config });
  cleanups.push(async () => {
    await app.close();
    if (options.redisUrl === undefined) await removeTestQueue(queue);
    else queue.disconnect().catch(() => undefined);
  });
  return { app, queue };
}

/** Bytes of a fixture PDF. */
export function fixturePdf(name: string): Promise<Buffer> {
  return readFile(repoPath("fixtures/documents", name));
}

export interface FilePart {
  data: Buffer;
  fileName?: string;
  contentType?: string;
}

/** A multipart/form-data body with text fields and an optional file part named "file". */
export function multipart(fields: Record<string, string>, file?: FilePart) {
  const boundary = "----lomi-test-boundary";
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`),
    );
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.fileName ?? "doc.pdf"}"\r\n` +
          `Content-Type: ${file.contentType ?? "application/pdf"}\r\n\r\n`,
      ),
      file.data,
      Buffer.from("\r\n"),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

/** POST /documents with a PDF. */
export function uploadDocument(
  app: FastifyInstance,
  file: FilePart,
  fields: Record<string, string> = { type: "invoice" },
): Promise<LightMyRequestResponse> {
  return app.inject({ method: "POST", url: "/documents", ...multipart(fields, file) });
}

/** POST /documents/:id/versions with a PDF. */
export function uploadVersion(app: FastifyInstance, documentId: string, file: FilePart): Promise<LightMyRequestResponse> {
  return app.inject({ method: "POST", url: `/documents/${documentId}/versions`, ...multipart({}, file) });
}

/** Ids of the jobs waiting or delayed on the queue, sorted. */
export async function pendingJobs(queue: ExtractionQueue): Promise<{ id: string; data: unknown }[]> {
  const jobs = await queue.getJobs(["waiting", "delayed", "prioritized"]);
  return jobs.map((job) => ({ id: job.id ?? "", data: job.data as unknown })).sort((a, b) => a.id.localeCompare(b.id));
}

export interface ValueSpec {
  field: string;
  fieldType: string;
  value: string | null;
  evidence?: string | null;
  gapReason?: string | null;
  carry?: CarryKind;
  previousValueId?: string | null;
  reviewState?: ReviewState;
}

/** The five invoice fields as the worker would extract invoice-001 v1. */
export const INVOICE_V1: readonly ValueSpec[] = [
  { field: "invoice_number", fieldType: "string", value: "INV-2025-0847", evidence: "Invoice Number: INV-2025-0847" },
  { field: "issue_date", fieldType: "date", value: "2025-09-14", evidence: "Issue Date: September 14, 2025" },
  { field: "due_date", fieldType: "date", value: "2025-10-14", evidence: "Due Date: October 14, 2025" },
  { field: "vendor_name", fieldType: "string", value: "Meridian Office Supplies LLC", evidence: "Meridian Office Supplies LLC" },
  { field: "total_amount", fieldType: "money", value: "5230.29", evidence: "Total Due: $5,230.29" },
];

export interface VersionSpec {
  documentId: string;
  version: number;
  type?: DocumentType;
  status?: VersionStatus;
  parsedText?: string | null;
  attempts?: number;
  lastError?: string | null;
  comparedToVersionId?: string | null;
  values?: readonly ValueSpec[];
}

/** Inserts a document (once), a version with the given status, and its values. Returns their ids. */
export async function insertVersion(spec: VersionSpec): Promise<{ versionId: string; valueIds: Record<string, string> }> {
  const { documentId, version, type = "invoice", status = "extracted", values = [] } = spec;
  await prisma.document.upsert({
    where: { id: documentId },
    create: { id: documentId, type, title: documentId },
    update: {},
  });
  const row = await prisma.documentVersion.create({
    data: {
      documentId,
      version,
      fileName: `${documentId}-v${version}.pdf`,
      fileSha256: `sha-${documentId}-${version}`,
      pdf: Buffer.from("%PDF-1.4"),
      status,
      parsedText: spec.parsedText === undefined ? `text of v${version}` : spec.parsedText,
      attempts: spec.attempts ?? 0,
      lastError: spec.lastError ?? null,
      comparedToVersionId: spec.comparedToVersionId ?? null,
    },
  });
  const created = await prisma.extractedValue.createManyAndReturn({
    data: values.map((v) => ({
      versionId: row.id,
      field: v.field,
      fieldType: v.fieldType,
      value: v.value,
      evidence: v.evidence ?? null,
      gapReason: v.gapReason ?? (v.value === null ? "not found in document" : null),
      carry: v.carry ?? "first",
      previousValueId: v.previousValueId ?? null,
      reviewState: v.reviewState ?? "pending",
    })),
    select: { id: true, field: true },
  });
  return { versionId: row.id, valueIds: Object.fromEntries(created.map((v) => [v.field, v.id])) };
}

/** The JSON body of a response. */
export function json<T = Record<string, unknown>>(response: LightMyRequestResponse): T {
  return response.json<T>();
}
