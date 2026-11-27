import { afterEach, describe, expect, it } from "vitest";
import {
  API_URL,
  compose,
  getDocument,
  log,
  sql,
  uploadFixture,
  waitForApi,
  waitForStatus,
} from "./stack.js";

// The fake LLM takes 10 s per call, so a version stays in "extracting" long enough to be hit.
// Tests share one stack and run in order; each one waits until its documents are settled, so
// the next test starts from a quiet stack. The retry test is last because it swaps the worker.

afterEach(async ({ task }) => {
  if (task.result?.state !== "fail") return;
  log(`${task.name} FAILED, worker logs:`);
  console.log(await compose(["logs", "--tail", "40", "--no-log-prefix", "worker"]).catch(() => "no worker logs available"));
});

/** Number of versions that are still queued or extracting, across the whole stack. */
async function unsettledVersions(): Promise<number> {
  const [count] = await sql(`SELECT count(*) FROM "DocumentVersion" WHERE status IN ('queued', 'extracting')`);
  return Number(count);
}

describe("chaos checks against the compose stack", () => {
  it("returns an upload in under a second with status queued", async () => {
    const label = "upload test";
    const upload = await uploadFixture("invoice-001.pdf");
    log(`${label}: ${upload.status} ${upload.accepted.status} in ${Math.round(upload.elapsedMs)} ms`);

    expect(upload.status).toBe(202);
    expect(upload.accepted.status).toBe("queued");
    expect(upload.elapsedMs).toBeLessThan(1_000);

    await waitForStatus(upload.accepted.documentId, "extracted", { label });
  });

  it("recovers a version whose worker was killed mid-extraction, as attempt 2", async () => {
    const label = "kill test";
    const { documentId } = (await uploadFixture("invoice-001.pdf")).accepted;
    await waitForStatus(documentId, "extracting", { label });

    log(`${label}: version 1 is extracting, killing the worker`);
    await compose(["kill", "worker"]);
    await compose(["up", "-d", "--no-deps", "worker"]);
    log(`${label}: worker started again`);

    const document = await waitForStatus(documentId, "extracted", {
      label,
      note: "waiting for the lease to expire and the reconciler to re-enqueue",
      timeoutMs: 180_000,
    });
    log(`${label}: extracted, attempts = ${document.version.attempts}`);
    expect(document.version.attempts).toBe(2);
  });

  it("rebuilds the queue from Postgres after FLUSHALL, a killed worker and a restart", async () => {
    const label = "flush test";
    const first = (await uploadFixture("invoice-001.pdf")).accepted;
    const second = (await uploadFixture("invoice-001.v2.pdf", { documentId: first.documentId })).accepted;
    expect(second.version).toBe(2);
    await waitForStatus(first.documentId, "extracting", { label, version: 1 });
    expect((await getDocument(first.documentId, 2)).version.status).toBe("queued");

    log(`${label}: v1 is extracting and v2 is queued, flushing Redis and killing the worker`);
    await compose(["exec", "-T", "redis", "redis-cli", "FLUSHALL"]);
    await compose(["kill", "worker"]);
    log(`${label}: restarting the stack`);
    await compose(["restart"]);
    await waitForApi(label);

    const v1 = await waitForStatus(first.documentId, "extracted", {
      label,
      version: 1,
      note: "waiting for v1 (lease expiry, then reconciler)",
      timeoutMs: 180_000,
    });
    const v2 = await waitForStatus(first.documentId, "extracted", { label, version: 2, timeoutMs: 180_000 });
    log(`${label}: v1 attempts = ${v1.version.attempts}, v2 attempts = ${v2.version.attempts}`);

    expect(v1.version.attempts).toBe(2);
    expect(v2.version.attempts).toBe(1);
    expect(await unsettledVersions()).toBe(0);
  });

  it("returns the same version when the same file is uploaded twice", async () => {
    const label = "dedupe test";
    const first = await uploadFixture("market-report-excerpt-001.pdf", { type: "market_report" });
    const second = await uploadFixture("market-report-excerpt-001.pdf", { documentId: first.accepted.documentId });
    log(`${label}: second upload returned ${second.status}, version ${second.accepted.version}`);

    expect(second.status).toBe(200);
    // The status is the version's current one and may have moved on, so compare identity only.
    expect(second.accepted).toMatchObject({
      documentId: first.accepted.documentId,
      versionId: first.accepted.versionId,
      version: 1,
    });
    const versions = await fetch(`${API_URL}/documents/${first.accepted.documentId}/versions`).then((r) => r.json());
    expect(versions).toMatchObject({ versions: [{ id: first.accepted.versionId }] });

    await waitForStatus(first.accepted.documentId, "extracted", { label });
  });

  it("never stores a (versionId, field) pair twice", async () => {
    const duplicates = await sql(
      'SELECT "versionId", field, count(*) FROM "ExtractedValue" GROUP BY 1, 2 HAVING count(*) > 1',
    );
    const [total] = await sql('SELECT count(*) FROM "ExtractedValue"');
    log(`duplicate test: ${total} values, ${duplicates.length} duplicated pairs`);

    expect(duplicates).toEqual([]);
    // Guards against a vacuous pass: the earlier tests extracted several documents.
    expect(Number(total)).toBeGreaterThan(0);
  });

  it("fails after 3 attempts with an invalid key and extracts as attempt 4 after retry", async () => {
    const label = "retry test";
    log(`${label}: starting the worker with LLM_PROVIDER=anthropic and an invalid key`);
    await compose(["up", "-d", "--no-deps", "--force-recreate", "worker"], {
      env: { E2E_LLM_PROVIDER: "anthropic", E2E_ANTHROPIC_API_KEY: "sk-ant-invalid-e2e-key" },
    });
    const { documentId, versionId } = (await uploadFixture("invoice-001.pdf")).accepted;

    const failed = await waitForStatus(documentId, "failed", {
      label,
      note: "waiting for 3 failed attempts (backoff 5 s, then 20 s)",
      timeoutMs: 120_000,
    });
    log(`${label}: failed after ${failed.version.attempts} attempts: ${failed.version.lastError}`);
    expect(failed.version.attempts).toBe(3);
    expect(failed.version.lastError).toBeTruthy();

    log(`${label}: switching the worker back to the fake LLM and retrying`);
    await compose(["up", "-d", "--no-deps", "--force-recreate", "worker"]);
    const retry = await fetch(`${API_URL}/documents/${documentId}/retry`, { method: "POST" });
    expect(retry.status).toBe(202);

    const extracted = await waitForStatus(documentId, "extracted", { label });
    log(`${label}: extracted, attempts = ${extracted.version.attempts}`);
    expect(extracted.version.attempts).toBe(4);
    expect(await sql(`SELECT attempt, outcome FROM "ExtractionAttempt" WHERE "versionId" = '${versionId}' ORDER BY attempt`)).toEqual([
      "1|failed",
      "2|failed",
      "3|failed",
      "4|succeeded",
    ]);
  });
});
