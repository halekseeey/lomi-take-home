import { idParamsSchema, reviewRequestSchema, reviewResponseSchema } from "@lomi/core";
import type { FastifyInstance } from "fastify";
import type { ApiContext } from "#src/deps.js";
import { conflict, notFound } from "#src/errors.js";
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

      const review = await tx.review.create({
        data:
          body.action === "approve"
            ? { valueId: id, action: "approve" }
            : { valueId: id, action: "correct", correctedValue: body.value, note: body.note ?? null },
      });
      const reviewState = body.action === "approve" ? "approved" : "corrected";
      await tx.extractedValue.update({ where: { id }, data: { reviewState } });
      return { valueId: id, reviewState, review: toReviewDto(review) } as const;
    });

    return sendJson(reply, reviewResponseSchema, result);
  });
}
