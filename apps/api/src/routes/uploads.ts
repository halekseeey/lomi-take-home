import { createHash, randomUUID } from "node:crypto";
import {
  createDocumentFieldsSchema,
  idParamsSchema,
  versionAcceptedSchema,
  type VersionAccepted,
} from "@lomi/core";
import type { Prisma } from "@lomi/db";
import type { FastifyInstance } from "fastify";
import type { ApiContext } from "#src/deps.js";
import { notFound } from "#src/errors.js";
import { enqueueAfterCommit } from "#src/redis.js";
import { sendJson } from "#src/reply.js";
import { readPdfUpload, type PdfUpload } from "#src/upload.js";

interface Stored {
  accepted: VersionAccepted;
  /** False when the file matched the latest version and nothing was written. */
  created: boolean;
}

function newVersionData(documentId: string, version: number, { fileName, bytes }: PdfUpload) {
  return {
    documentId,
    version,
    fileName,
    fileSha256: createHash("sha256").update(bytes).digest("hex"),
    pdf: new Uint8Array(bytes),
    status: "queued" as const,
  } satisfies Prisma.DocumentVersionUncheckedCreateInput;
}

/**
 * `POST /documents` and `POST /documents/:id/versions` (PLAN.md "Upload (API)"). The request
 * only stores the PDF and queues the version: it never parses the PDF or calls the LLM.
 */
export function registerUploadRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { prisma } = ctx;

  app.post("/documents", async (request, reply) => {
    const upload = await readPdfUpload(request);
    const fields = createDocumentFieldsSchema.parse(upload.fields);
    const documentId = randomUUID();
    const title = fields.title ?? upload.fileName.replace(/\.pdf$/i, "");

    const version = await prisma.$transaction(async (tx) => {
      await tx.document.create({ data: { id: documentId, type: fields.type, title } });
      return tx.documentVersion.create({
        data: newVersionData(documentId, 1, upload),
        select: { id: true, version: true, status: true },
      });
    });

    await enqueueAfterCommit(ctx, version.id, request.log);
    return sendJson(reply, versionAcceptedSchema, { documentId, versionId: version.id, ...version }, 202);
  });

  app.post("/documents/:id/versions", async (request, reply) => {
    const { id: documentId } = idParamsSchema.parse(request.params);
    const upload = await readPdfUpload(request);
    const data = newVersionData(documentId, 0, upload);

    // The document row lock serialises uploads to one document: two concurrent uploads cannot
    // both take version N+1 (the unique index would reject one of them with a 500), and the
    // "same file as the latest version" check sees every committed upload.
    const stored = await prisma.$transaction(async (tx): Promise<Stored> => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Document" WHERE id = ${documentId} FOR UPDATE`;
      if (locked.length === 0) throw notFound(`Document ${documentId} does not exist.`);

      const latest = await tx.documentVersion.findFirst({
        where: { documentId },
        orderBy: { version: "desc" },
        select: { id: true, version: true, status: true, fileSha256: true },
      });
      if (latest?.fileSha256 === data.fileSha256) {
        return { created: false, accepted: { documentId, versionId: latest.id, version: latest.version, status: latest.status } };
      }
      const created = await tx.documentVersion.create({
        data: { ...data, version: (latest?.version ?? 0) + 1 },
        select: { id: true, version: true, status: true },
      });
      return { created: true, accepted: { documentId, versionId: created.id, version: created.version, status: created.status } };
    });

    if (stored.created) await enqueueAfterCommit(ctx, stored.accepted.versionId, request.log);
    return sendJson(reply, versionAcceptedSchema, stored.accepted, stored.created ? 202 : 200);
  });
}
