import type { Progress, ReviewDto, VersionSummary } from "@lomi/core";
import { Prisma, type PrismaClient, type Review } from "@lomi/db";

/** Columns of a version summary; never includes the PDF bytes or the parsed text. */
export const versionSummarySelect = {
  id: true,
  version: true,
  status: true,
  attempts: true,
  lastError: true,
  fileName: true,
  createdAt: true,
} satisfies Prisma.DocumentVersionSelect;

type SummaryRow = Prisma.DocumentVersionGetPayload<{ select: typeof versionSummarySelect }>;

/** Converts a version row to its DTO. */
export function toVersionSummary(row: SummaryRow): VersionSummary {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/** Converts a review row to its DTO. */
export function toReviewDto(row: Review): ReviewDto {
  return {
    id: row.id,
    action: row.action,
    correctedValue: row.correctedValue,
    note: row.note,
    carriedFromReviewId: row.carriedFromReviewId,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Include clause for the latest review of a value. The id breaks ties between reviews with the
 * same timestamp, and matches the order the worker uses when it carries a review over.
 */
export const latestReview = {
  reviews: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
} satisfies Prisma.ExtractedValueInclude;

/** Review counts of a version that has no values yet. */
export const EMPTY_PROGRESS: Progress = { pending: 0, approved: 0, corrected: 0, carriedOver: 0, gaps: 0 };

interface ProgressRow {
  versionId: string;
  reviewState: string;
  gap: boolean;
  count: number;
}

/**
 * Progress of each given version with one GROUP BY over all of them. Versions without values
 * are absent from the result.
 */
export async function progressByVersion(
  prisma: PrismaClient,
  versionIds: readonly string[],
): Promise<Map<string, Progress>> {
  const result = new Map<string, Progress>();
  if (versionIds.length === 0) return result;
  const rows = await prisma.$queryRaw<ProgressRow[]>`
    SELECT "versionId", "reviewState"::text AS "reviewState", ("value" IS NULL) AS gap, count(*)::int AS count
    FROM "ExtractedValue"
    WHERE "versionId" IN (${Prisma.join(versionIds)})
    GROUP BY "versionId", "reviewState", ("value" IS NULL)`;
  for (const row of rows) {
    const progress = result.get(row.versionId) ?? { ...EMPTY_PROGRESS };
    switch (row.reviewState) {
      case "pending":
        if (row.gap) progress.gaps += row.count;
        else progress.pending += row.count;
        break;
      case "approved":
        progress.approved += row.count;
        break;
      case "corrected":
        progress.corrected += row.count;
        break;
      case "carried_over":
        progress.carriedOver += row.count;
        break;
    }
    result.set(row.versionId, progress);
  }
  return result;
}
