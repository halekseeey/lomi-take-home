import type { PrismaClient } from "@lomi/db";

// Lease times use the database clock (now()) everywhere, so workers with skewed clocks still
// agree on whether a lease has expired. The lease is 60 s in both statements below.

/** A won claim: the attempt number, and attemptBase to count it against MAX_ATTEMPTS. */
export interface Claim {
  attempt: number;
  attemptBase: number;
}

/**
 * Claims a version for one attempt, or returns null when the claim matches no row. The single conditional UPDATE is the guard against double processing: a
 * job delivered twice, a double-click on retry or two workers racing all end with one winner,
 * because Postgres re-checks the WHERE clause on the locked row. It also takes over a version
 * whose worker died (lease expired), and keeps versions of one document in order: it refuses
 * while an earlier version of the same document is still queued or extracting.
 */
export async function claimVersion(prisma: PrismaClient, versionId: string): Promise<Claim | null> {
  const rows = await prisma.$queryRaw<{ id: string; attempts: number; attemptBase: number }[]>`
    UPDATE "DocumentVersion" v
    SET status = 'extracting', attempts = attempts + 1,
        "leaseUntil" = now() + interval '60 seconds', "lastError" = NULL
    WHERE v.id = ${versionId}
      AND (v.status = 'queued' OR (v.status = 'extracting' AND v."leaseUntil" < now()))
      AND NOT EXISTS (
        SELECT 1 FROM "DocumentVersion" p
        WHERE p."documentId" = v."documentId" AND p.version < v.version
          AND p.status IN ('queued', 'extracting'))
    RETURNING id, attempts, "attemptBase"`;
  const row = rows[0];
  return row ? { attempt: row.attempts, attemptBase: row.attemptBase } : null;
}

/**
 * Extends the lease every `intervalMs` while an attempt runs; call the returned function to
 * stop. A killed worker stops heartbeating, so its lease runs out and the reconciler hands the
 * version to a new attempt. The update is fenced by the attempt number: once a newer attempt
 * owns the version, this heartbeat matches no row and stops, so a stale worker can never keep
 * a lease alive that it no longer owns.
 */
export function startHeartbeat(
  prisma: PrismaClient,
  versionId: string,
  attempt: number,
  intervalMs: number,
): () => void {
  let stopped = false;
  const timer = setInterval(() => {
    prisma.$executeRaw`
      UPDATE "DocumentVersion" SET "leaseUntil" = now() + interval '60 seconds'
      WHERE id = ${versionId} AND status = 'extracting' AND attempts = ${attempt}`.then(
      (count) => {
        // A beat that waited for this attempt's own commit matches no row; that is not a loss.
        if (count > 0 || stopped) return;
        clearInterval(timer);
        console.warn(`version ${versionId}: attempt ${attempt} lost its lease; heartbeat stopped`);
      },
      // A missed beat is not fatal: the 60 s lease outlasts two missed beats at the default 20 s.
      (error: unknown) => console.error(`version ${versionId}: heartbeat failed`, error),
    );
  }, intervalMs);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
