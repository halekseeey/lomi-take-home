import { correctionError, fieldTypeSchema, idParamsSchema, reviewRequestSchema, reviewResponseSchema, sameValue } from "@lomi/core";
import type { FastifyInstance } from "fastify";
import type { ApiContext } from "#src/deps.js";
import { badRequest, conflict, notFound } from "#src/errors.js";
import { toReviewDto } from "#src/queries.js";
import { sendJson } from "#src/reply.js";

/** `POST /values/:id/review` (PLAN.md "Endpoints"). */
export function registerValueRoutes(app: FastifyInstance, { prisma }: ApiContext): void {
  app.post("/values/:id/review", async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = reviewRequestSchema.parse(request.body);

    const result = await prisma.$transaction(async (tx) => {
      // The row lock comes first. A worker commit that carries reviews over locks the same rows
      // FOR SHARE, so this transaction either commits before it (and its review is carried) or
      // runs after it and sees a newer extracted version below. A review can never be lost
      // between the two.
      const locked = await tx.$queryRaw<{ versionId: string }[]>`
        SELECT "versionId" FROM "ExtractedValue" WHERE id = ${id} FOR UPDATE`;
      const versionId = locked[0]?.versionId;
      if (!versionId) throw notFound(`Value ${id} does not exist.`);

      const { documentId } = await tx.documentVersion.findUniqueOrThrow({
        where: { id: versionId },
        select: { documentId: true },
      });
      const latest = await tx.documentVersion.findFirst({
        where: { documentId, status: "extracted" },
        orderBy: { version: "desc" },
        select: { id: true, version: true },
      });
      if (latest?.id !== versionId) {
        throw conflict(
          `This value belongs to an older version; review the latest extracted version (v${latest?.version ?? "?"}) instead.`,
        );
      }

      // A correction that means the same as what was extracted is not a correction: it is stored
      // as an approve (keeping its note), so the effective value is the original again. A gap has
      // no extracted value, so anything typed into it is a correction.
      const extracted = await tx.extractedValue.findUniqueOrThrow({
        where: { id },
        select: { fieldType: true, value: true },
      });
      const fieldType = fieldTypeSchema.parse(extracted.fieldType);
      // A correction must pass the same format check as an LLM value (after trimming).
      if (body.action === "correct") {
        const problem = correctionError(fieldType, body.value);
        if (problem) throw badRequest(problem);
      }
      const approves =
        body.action === "approve" || (extracted.value !== null && sameValue(fieldType, body.value, extracted.value));

      const review = await tx.review.create({
        data: approves
          ? { valueId: id, action: "approve", note: body.note ?? null }
          : { valueId: id, action: "correct", correctedValue: body.action === "correct" ? body.value : null, note: body.note ?? null },
      });
      const reviewState = approves ? "approved" : "corrected";
      await tx.extractedValue.update({ where: { id }, data: { reviewState } });
      return { valueId: id, reviewState, review: toReviewDto(review) } as const;
    });

    return sendJson(reply, reviewResponseSchema, result);
  });
}
