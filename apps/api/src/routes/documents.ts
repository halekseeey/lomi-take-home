import {
  documentDetailSchema,
  documentListSchema,
  documentQuerySchema,
  getFields,
  idParamsSchema,
  progressSchema,
  versionAcceptedSchema,
  versionListSchema,
  versionTextParamsSchema,
  versionTextSchema,
  type ExtractedValueDto,
} from "@lomi/core";
import { Prisma } from "@lomi/db";
import type { FastifyInstance } from "fastify";
import type { ApiContext } from "#src/deps.js";
import { conflict, notFound } from "#src/errors.js";
import {
  EMPTY_PROGRESS,
  latestReview,
  progressByVersion,
  toReviewDto,
  toVersionSummary,
  versionSummarySelect,
} from "#src/queries.js";
import { enqueueAfterCommit } from "#src/redis.js";
import { sendJson } from "#src/reply.js";

/** Read endpoints of PLAN.md "API and UI", the retry of a failed version and the delete of a document. */
export function registerDocumentRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { prisma } = ctx;

  app.get("/documents", async (_request, reply) => {
    const documents = await prisma.document.findMany({
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { versions: { orderBy: { version: "desc" }, select: versionSummarySelect } },
    });
    const latestExtracted = documents.flatMap((doc) => doc.versions.find((v) => v.status === "extracted")?.id ?? []);
    const progress = await progressByVersion(prisma, latestExtracted);

    const rows = documents.flatMap((doc) => {
      const [latest] = doc.versions;
      if (!latest) return [];
      const extracted = doc.versions.find((v) => v.status === "extracted");
      return [
        {
          id: doc.id,
          type: doc.type,
          title: doc.title,
          latestVersion: toVersionSummary(latest),
          progress: extracted ? (progress.get(extracted.id) ?? EMPTY_PROGRESS) : null,
        },
      ];
    });
    return sendJson(reply, documentListSchema, { documents: rows });
  });

  app.get("/documents/:id", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const { version: requested } = documentQuerySchema.parse(request.query);

    const document = await prisma.document.findUnique({ where: { id } });
    if (!document) throw notFound(`Document ${id} does not exist.`);
    const version = await prisma.documentVersion.findFirst({
      where: { documentId: id, ...(requested === undefined ? {} : { version: requested }) },
      orderBy: { version: "desc" },
      select: { ...versionSummarySelect, comparedToVersionId: true },
    });
    if (!version) {
      throw notFound(requested === undefined ? `Document ${id} has no versions.` : `Document ${id} has no version ${requested}.`);
    }

    const [rows, compared] = await Promise.all([
      prisma.extractedValue.findMany({ where: { versionId: version.id }, include: latestReview }),
      version.comparedToVersionId
        ? prisma.documentVersion.findUnique({ where: { id: version.comparedToVersionId }, select: { version: true } })
        : null,
    ]);
    const previousIds = rows.flatMap((row) => row.previousValueId ?? []);
    const previousRows =
      previousIds.length === 0
        ? []
        : await prisma.extractedValue.findMany({ where: { id: { in: previousIds } }, include: latestReview });
    const previousById = new Map(previousRows.map((row) => [row.id, row]));

    // Values come back in the field order of the document type, not in insertion order.
    const order = new Map<string, number>(getFields(document.type).map(({ field }, index) => [field, index]));
    const values: ExtractedValueDto[] = rows
      .toSorted((a, b) => (order.get(a.field) ?? 0) - (order.get(b.field) ?? 0))
      .map((row) => {
        const review = row.reviews[0] ?? null;
        const previous = row.previousValueId ? previousById.get(row.previousValueId) : undefined;
        const previousReview = previous?.reviews[0] ?? null;
        return {
          id: row.id,
          field: row.field,
          fieldType: row.fieldType as ExtractedValueDto["fieldType"],
          value: row.value,
          effectiveValue: review?.correctedValue ?? row.value,
          evidence: row.evidence,
          gapReason: row.gapReason,
          carry: row.carry,
          reviewState: row.reviewState,
          review: review && toReviewDto(review),
          previous: previous
            ? {
                id: previous.id,
                value: previous.value,
                effectiveValue: previousReview?.correctedValue ?? previous.value,
                review: previousReview && toReviewDto(previousReview),
              }
            : null,
        };
      });

    return sendJson(reply, documentDetailSchema, {
      id: document.id,
      type: document.type,
      title: document.title,
      version: { ...toVersionSummary(version), comparedToVersion: compared?.version ?? null },
      values,
    });
  });

  app.get("/documents/:id/versions", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    await requireDocument(ctx, id);
    const versions = await prisma.documentVersion.findMany({
      where: { documentId: id },
      orderBy: { version: "asc" },
      select: versionSummarySelect,
    });
    return sendJson(reply, versionListSchema, { versions: versions.map(toVersionSummary) });
  });

  app.get("/documents/:id/versions/:n/text", async (request, reply) => {
    const { id, n } = versionTextParamsSchema.parse(request.params);
    const row = await prisma.documentVersion.findUnique({
      where: { documentId_version: { documentId: id, version: n } },
      select: { version: true, parsedText: true },
    });
    if (!row) throw notFound(`Document ${id} has no version ${n}.`);
    return sendJson(reply, versionTextSchema, { version: row.version, text: row.parsedText });
  });

  app.get("/documents/:id/progress", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    await requireDocument(ctx, id);
    const latest = await prisma.documentVersion.findFirst({
      where: { documentId: id, status: "extracted" },
      orderBy: { version: "desc" },
      select: { id: true },
    });
    const progress = latest ? (await progressByVersion(prisma, [latest.id])).get(latest.id) : undefined;
    return sendJson(reply, progressSchema, progress ?? EMPTY_PROGRESS);
  });

  app.post("/documents/:id/retry", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    await requireDocument(ctx, id);

    // One conditional statement: only the latest version, only while failed. A double click
    // matches nothing the second time, because the version is already queued. attemptBase moves
    // up to attempts so the limit of 3 starts over while attempt numbers keep growing.
    const rows = await prisma.$queryRaw<{ id: string; version: number; status: "queued" }[]>`
      UPDATE "DocumentVersion"
      SET status = 'queued', "lastError" = NULL, "leaseUntil" = NULL, "attemptBase" = attempts
      WHERE id = (SELECT id FROM "DocumentVersion" WHERE "documentId" = ${id} ORDER BY version DESC LIMIT 1)
        AND status = 'failed'
      RETURNING id, version, status::text AS status`;
    const row = rows[0];
    if (!row) throw conflict("Only a failed latest version can be retried.");

    await enqueueAfterCommit(ctx, row.id, request.log);
    return sendJson(reply, versionAcceptedSchema, { documentId: id, versionId: row.id, version: row.version, status: row.status }, 202);
  });

  app.delete("/documents/:id", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    try {
      await prisma.$transaction(async (tx) => {
        // Locking the version rows first closes two races: a worker claim waits for this
        // transaction and then matches nothing (the version is gone), and the status check below
        // cannot go stale before the delete.
        const versions = await tx.$queryRaw<{ status: string }[]>`
          SELECT status::text AS status FROM "DocumentVersion" WHERE "documentId" = ${id} FOR UPDATE`;
        const exists = await tx.document.findUnique({ where: { id }, select: { id: true } });
        if (!exists) throw notFound(`Document ${id} does not exist.`);
        if (versions.some((v) => v.status === "queued" || v.status === "extracting")) {
          throw conflict("This document is being extracted. Wait until extraction finishes, then delete it.");
        }

        // Foreign keys are onDelete: Restrict, so children go first: reviews, attempts and
        // values (which reference versions), then versions, then the document.
        const ofDocument = { documentId: id };
        await tx.review.deleteMany({ where: { value: { version: ofDocument } } });
        await tx.extractionAttempt.deleteMany({ where: { version: ofDocument } });
        await tx.extractedValue.deleteMany({ where: { version: ofDocument } });
        await tx.documentVersion.deleteMany({ where: ofDocument });
        await tx.document.delete({ where: { id } });
      });
    } catch (error) {
      // A version uploaded while this ran makes the final delete violate its foreign key.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        throw conflict("A new version was uploaded while deleting. Try again.");
      }
      throw error;
    }
    return reply.status(204).send();
  });
}

async function requireDocument({ prisma }: ApiContext, id: string): Promise<void> {
  const found = await prisma.document.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw notFound(`Document ${id} does not exist.`);
}
