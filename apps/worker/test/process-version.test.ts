import { setTimeout as sleep } from "node:timers/promises";
import { getFields } from "@lomi/core";
import { Prisma, prisma } from "@lomi/db";
import { FAKE_MODEL, LlmSchemaError, LlmTimeoutError, PROMPT_VERSION, buildPrompt } from "@lomi/extraction";
import { describe, expect, it } from "vitest";
import { processVersion } from "#src/process-version.js";
import { WORKER_LOST_ATTEMPT, reconcile } from "#src/reconcile.js";
import { INVOICE_V1, INVOICE_V2, MARKET_REPORT, MEDIAN_INCOME_REASON } from "./fake-outputs.js";
import {
  createTestDeps,
  expireLease,
  getAttempts,
  getValues,
  getVersion,
  insertInvoiceV1,
  insertVersion,
  leaseSecondsLeft,
  pendingJobIds,
  retryFailedVersion,
  reviewAll,
  TEST_CONFIG,
  waitForAttemptRow,
  waitUntil,
} from "./helpers.js";

describe("processVersion", () => {
  it("extracts invoice v1 into exactly 5 values and one attempt with the prompt and raw response", async () => {
    const id = await insertInvoiceV1();
    const deps = createTestDeps({ outputs: INVOICE_V1 });

    expect(await processVersion(id, deps)).toEqual({ outcome: "extracted", attempt: 1 });

    const version = await getVersion(id);
    expect(version).toMatchObject({ status: "extracted", attempts: 1, leaseUntil: null, lastError: null, comparedToVersionId: null });
    expect(version.parsedText).toContain("Invoice Number: INV-2025-0847");

    const values = await getValues(id);
    expect(values.map((v) => [v.field, v.value, v.carry, v.reviewState])).toEqual([
      ["due_date", "2025-10-14", "first", "pending"],
      ["invoice_number", "INV-2025-0847", "first", "pending"],
      ["issue_date", "2025-09-14", "first", "pending"],
      ["total_amount", "5230.29", "first", "pending"],
      ["vendor_name", "Meridian Office Supplies LLC", "first", "pending"],
    ]);
    expect(values.find((v) => v.field === "total_amount")).toMatchObject({
      fieldType: "money",
      evidence: "Total Due: $5,230.29",
      gapReason: null,
      previousValueId: null,
    });

    const prompt = buildPrompt("invoice", getFields("invoice"), version.parsedText ?? "");
    const attempts = await getAttempts(id);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      attempt: 1,
      outcome: "succeeded",
      model: FAKE_MODEL,
      promptVersion: PROMPT_VERSION,
      systemPrompt: prompt.system,
      prompt: prompt.user,
      error: null,
    });
    expect(attempts[0]?.finishedAt).toBeInstanceOf(Date);
    expect(attempts[0]?.rawResponse).toEqual({ fields: expect.arrayContaining([expect.objectContaining({ field: "total_amount", value: "5230.29" })]) });
  });

  it("processing the same version twice in a row writes its values once", async () => {
    const id = await insertInvoiceV1();
    const deps = createTestDeps({ outputs: INVOICE_V1 });

    expect(await processVersion(id, deps)).toEqual({ outcome: "extracted", attempt: 1 });
    expect(await processVersion(id, deps)).toEqual({ outcome: "skipped" });

    expect(await prisma.extractedValue.count({ where: { versionId: id } })).toBe(5);
    expect((await getAttempts(id)).map((a) => a.outcome)).toEqual(["succeeded"]);
    expect(deps.llm.calls).toHaveLength(1);
  });

  it("processing the same version twice at once lets exactly one call through", async () => {
    const id = await insertInvoiceV1();
    const deps = createTestDeps({ outputs: INVOICE_V1, delayMs: 100 });

    const results = await Promise.all([processVersion(id, deps), processVersion(id, deps)]);

    expect(results.map((r) => r.outcome).sort()).toEqual(["extracted", "skipped"]);
    expect(await prisma.extractedValue.count({ where: { versionId: id } })).toBe(5);
    expect((await getAttempts(id)).map((a) => a.outcome)).toEqual(["succeeded"]);
    expect(await getVersion(id)).toMatchObject({ status: "extracted", attempts: 1 });
  });

  it("stores median_household_income of the market report as a gap with its reason", async () => {
    const id = await insertVersion({ documentId: "doc-report-001", type: "market_report", file: "market-report-excerpt-001.pdf" });
    const deps = createTestDeps({ outputs: MARKET_REPORT });

    expect(await processVersion(id, deps)).toEqual({ outcome: "extracted", attempt: 1 });

    const values = await getValues(id);
    expect(values).toHaveLength(6);
    expect(values.find((v) => v.field === "median_household_income")).toMatchObject({
      value: null,
      evidence: null,
      gapReason: MEDIAN_INCOME_REASON,
      reviewState: "pending",
    });
    expect(values.filter((v) => v.value !== null).map((v) => v.field)).toEqual([
      "average_rent_1br",
      "market_area",
      "report_quarter",
      "vacancy_rate",
      "year_over_year_rent_growth",
    ]);
  });

  it("stores a quote that is not in the document as a gap", async () => {
    const id = await insertInvoiceV1();
    const deps = createTestDeps({
      outputs: { ...INVOICE_V1, total_amount: { value: "9999.00", evidence: "Total Due: $9,999.00" } },
    });

    await processVersion(id, deps);

    const total = (await getValues(id)).find((v) => v.field === "total_amount");
    expect(total).toMatchObject({ value: null, evidence: null, gapReason: "quoted evidence does not appear in the document text" });
  });

  it("v2 uploaded while v1 is extracting waits, runs after v1 and re-opens exactly the 2 changed fields", async () => {
    const v1 = await insertInvoiceV1();
    const deps = createTestDeps({ outputs: INVOICE_V1, delayMs: 300 });
    const v1Run = processVersion(v1, deps);
    await waitForAttemptRow(v1);

    const v2 = await insertVersion({ documentId: "doc-invoice-001", type: "invoice", version: 2, file: "invoice-001.v2.pdf" });
    expect(await processVersion(v2, deps)).toEqual({ outcome: "skipped" });
    expect(await getVersion(v2)).toMatchObject({ status: "queued", attempts: 0 });

    expect(await v1Run).toEqual({ outcome: "extracted", attempt: 1 });
    // The v1 commit enqueued the waiting v2.
    expect(await pendingJobIds(deps.queue)).toEqual([v2]);

    const v1Reviews = await reviewAll(v1, { vendor_name: { value: "Meridian Office Supplies, LLC", note: "Name as on the W-9" } });
    deps.llm.outputs = INVOICE_V2;
    deps.llm.delayMs = 0;
    expect(await processVersion(v2, deps)).toEqual({ outcome: "extracted", attempt: 1 });

    expect((await getVersion(v2)).comparedToVersionId).toBe(v1);
    const v1Values = new Map((await getValues(v1)).map((v) => [v.field, v]));
    const v2Values = await getValues(v2);
    expect(v2Values.map((v) => [v.field, v.carry, v.reviewState])).toEqual([
      ["due_date", "changed", "pending"],
      ["invoice_number", "unchanged", "carried_over"],
      ["issue_date", "unchanged", "carried_over"],
      ["total_amount", "changed", "pending"],
      ["vendor_name", "unchanged", "carried_over"],
    ]);

    for (const value of v2Values) {
      const previous = v1Values.get(value.field);
      expect(value.previousValueId).toBe(previous?.id);
      if (value.carry === "changed") {
        expect(value.reviews).toEqual([]);
        continue;
      }
      expect(value.reviews).toHaveLength(1);
      expect(value.reviews[0]).toMatchObject({
        action: previous?.reviews[0]?.action,
        correctedValue: previous?.reviews[0]?.correctedValue,
        note: previous?.reviews[0]?.note,
        carriedFromReviewId: v1Reviews[value.field],
      });
    }
    expect(v2Values.find((v) => v.field === "vendor_name")?.reviews[0]).toMatchObject({
      action: "correct",
      correctedValue: "Meridian Office Supplies, LLC",
      note: "Name as on the W-9",
    });
    expect(v2Values.find((v) => v.field === "due_date")?.value).toBe("2025-11-13");
    expect(v2Values.find((v) => v.field === "total_amount")?.value).toBe("6126.45");
  });

  it("a review written on v1 while v2 is in its LLM call is carried over", async () => {
    const v1 = await insertInvoiceV1();
    const deps = createTestDeps({ outputs: INVOICE_V1 });
    await processVersion(v1, deps);
    const v2 = await insertVersion({ documentId: "doc-invoice-001", type: "invoice", version: 2, file: "invoice-001.v2.pdf" });
    deps.llm.outputs = INVOICE_V2;
    deps.llm.delayMs = 300;

    const v2Run = processVersion(v2, deps);
    await waitForAttemptRow(v2);
    // v1 is still the latest extracted version, so the reviewer can keep working on it.
    const v1Reviews = await reviewAll(v1);
    expect(await v2Run).toEqual({ outcome: "extracted", attempt: 1 });

    const carried = (await getValues(v2)).filter((v) => v.reviewState === "carried_over");
    expect(carried.map((v) => [v.field, v.reviews[0]?.carriedFromReviewId])).toEqual([
      ["invoice_number", v1Reviews.invoice_number],
      ["issue_date", v1Reviews.issue_date],
      ["vendor_name", v1Reviews.vendor_name],
    ]);
  });

  it("a review transaction still open on v1 when v2 commits is waited for and carried over", async () => {
    const v1 = await insertInvoiceV1();
    const deps = createTestDeps({ outputs: INVOICE_V1 });
    await processVersion(v1, deps);
    const v2 = await insertVersion({ documentId: "doc-invoice-001", type: "invoice", version: 2, file: "invoice-001.v2.pdf" });
    deps.llm.outputs = INVOICE_V2;

    let v2Run: Promise<unknown> = Promise.resolve();
    // The review endpoint's transaction: lock the value rows, then write. It holds the lock
    // until v2 has its LLM answer and has reached its commit.
    await prisma.$transaction(async (tx) => {
      const values = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "ExtractedValue" WHERE "versionId" = ${v1} FOR UPDATE`;
      v2Run = processVersion(v2, deps);
      await waitUntil("v2 has its LLM answer", async () =>
        (await prisma.extractionAttempt.count({ where: { versionId: v2, rawResponse: { not: Prisma.DbNull } } })) === 1);
      await sleep(100);
      expect((await getVersion(v2)).status).toBe("extracting");
      for (const { id } of values) {
        await tx.review.create({ data: { valueId: id, action: "approve" } });
        await tx.extractedValue.update({ where: { id }, data: { reviewState: "approved" } });
      }
    });

    expect(await v2Run).toEqual({ outcome: "extracted", attempt: 1 });
    expect((await getValues(v2)).map((v) => [v.field, v.reviewState])).toEqual([
      ["due_date", "pending"],
      ["invoice_number", "carried_over"],
      ["issue_date", "carried_over"],
      ["total_amount", "pending"],
      ["vendor_name", "carried_over"],
    ]);
  });

  it("a stale worker whose lease was taken over cannot commit", async () => {
    const id = await insertInvoiceV1();
    // The stale worker hangs in the LLM call and never heartbeats, like a paused process.
    // Its answer is all gaps, so any value it managed to write would show.
    const stale = createTestDeps({ outputs: {}, delayMs: 400 }, { heartbeatMs: 60_000 });
    const fresh = createTestDeps({ outputs: INVOICE_V1, delayMs: 1_000 });

    const staleRun = processVersion(id, stale);
    await waitForAttemptRow(id, 1);
    await expireLease(id);
    const freshRun = processVersion(id, fresh);
    await waitForAttemptRow(id, 2);

    // The stale worker wakes while attempt 2 is still in its LLM call, so no value exists yet
    // and only the attempt fence stops it from committing.
    expect(await staleRun).toMatchObject({ outcome: "fenced", attempt: 1 });
    expect(await getVersion(id)).toMatchObject({ status: "extracting", attempts: 2 });
    expect(await prisma.extractedValue.count({ where: { versionId: id } })).toBe(0);

    expect(await freshRun).toEqual({ outcome: "extracted", attempt: 2 });
    expect(await getVersion(id)).toMatchObject({ status: "extracted", attempts: 2, leaseUntil: null, lastError: null });
    const values = await getValues(id);
    expect(values).toHaveLength(5);
    expect(values.every((v) => v.value !== null)).toBe(true);
    // The fenced attempt wrote nothing, so its row is still running until the reconciler closes it.
    expect((await getAttempts(id)).map((a) => [a.attempt, a.outcome])).toEqual([[1, "running"], [2, "succeeded"]]);

    await reconcile(fresh);
    expect((await getAttempts(id)).map((a) => [a.attempt, a.outcome, a.error])).toEqual([
      [1, "failed", WORKER_LOST_ATTEMPT],
      [2, "succeeded", null],
    ]);
  });

  it("the heartbeat extends the lease while its attempt owns the version, and never after", async () => {
    const id = await insertInvoiceV1();
    const deps = createTestDeps({ outputs: INVOICE_V1, delayMs: 1_000 }, { heartbeatMs: 50 });
    const run = processVersion(id, deps);
    await waitForAttemptRow(id);

    await prisma.$executeRaw`UPDATE "DocumentVersion" SET "leaseUntil" = now() + interval '1 second' WHERE id = ${id}`;
    await sleep(150);
    expect(await leaseSecondsLeft(id)).toBeGreaterThan(55);

    // A newer attempt takes the version over; the old heartbeat must leave its lease alone.
    await prisma.$executeRaw`UPDATE "DocumentVersion" SET attempts = 2, "leaseUntil" = now() + interval '1 second' WHERE id = ${id}`;
    await sleep(150);
    expect(await leaseSecondsLeft(id)).toBeLessThan(1);

    expect(await run).toMatchObject({ outcome: "fenced", attempt: 1 });
    expect(await prisma.extractedValue.count({ where: { versionId: id } })).toBe(0);
  });
});

describe("processVersion failure path", () => {
  it("fails the attempt, re-queues with 5 s then 20 s delays, and fails the version after 3 attempts", async () => {
    const id = await insertInvoiceV1();
    const message = "LLM call to fake timed out after 45 s";
    const deps = createTestDeps({ error: new LlmTimeoutError(message) }, { retryDelaysMs: [5_000, 20_000] });

    expect(await processVersion(id, deps)).toEqual({ outcome: "retrying", attempt: 1, delayMs: 5_000, error: message });
    expect(await getVersion(id)).toMatchObject({ status: "queued", attempts: 1, leaseUntil: null, lastError: message });
    const job = await deps.queue.getJob(id);
    expect(job?.data).toEqual({ versionId: id });
    expect(job?.opts.delay).toBe(5_000);
    expect(await job?.getState()).toBe("delayed");

    expect(await processVersion(id, deps)).toEqual({ outcome: "retrying", attempt: 2, delayMs: 20_000, error: message });
    expect(await processVersion(id, deps)).toEqual({ outcome: "failed", attempt: 3, error: message });

    expect(await getVersion(id)).toMatchObject({ status: "failed", attempts: 3, leaseUntil: null, lastError: message });
    expect((await getAttempts(id)).map((a) => [a.attempt, a.outcome, a.error])).toEqual([
      [1, "failed", message],
      [2, "failed", message],
      [3, "failed", message],
    ]);
    expect(await prisma.extractedValue.count()).toBe(0);
    // A failed version is not claimed again until the retry endpoint re-queues it.
    expect(await processVersion(id, deps)).toEqual({ outcome: "skipped" });
  });

  it("a version failed after 3 attempts and then retried completes as attempt 4", async () => {
    const id = await insertInvoiceV1();
    const deps = createTestDeps({ outputs: INVOICE_V1, error: new Error("overloaded") });
    for (let i = 0; i < 3; i++) await processVersion(id, deps);
    expect(await getVersion(id)).toMatchObject({ status: "failed", attempts: 3 });

    await retryFailedVersion(id);
    deps.llm.error = undefined;
    expect(await processVersion(id, deps)).toEqual({ outcome: "extracted", attempt: 4 });

    expect(await getVersion(id)).toMatchObject({ status: "extracted", attempts: 4, attemptBase: 3, lastError: null });
    expect((await getAttempts(id)).map((a) => [a.attempt, a.outcome])).toEqual([
      [1, "failed"],
      [2, "failed"],
      [3, "failed"],
      [4, "succeeded"],
    ]);
    expect(await getValues(id)).toHaveLength(5);
  });

  it("after a retry, the attempt limit and the retry delays start again from attempt 1", async () => {
    const id = await insertInvoiceV1();
    const deps = createTestDeps({ error: new Error("overloaded") });
    for (let i = 0; i < 3; i++) await processVersion(id, deps);
    await retryFailedVersion(id);

    expect(await processVersion(id, deps)).toMatchObject({ outcome: "retrying", attempt: 4, delayMs: TEST_CONFIG.retryDelaysMs[0] });
    expect(await processVersion(id, deps)).toMatchObject({ outcome: "retrying", attempt: 5, delayMs: TEST_CONFIG.retryDelaysMs[1] });
    expect(await processVersion(id, deps)).toMatchObject({ outcome: "failed", attempt: 6 });
  });

  it("stores the raw response when the LLM answer does not match the schema", async () => {
    const id = await insertInvoiceV1();
    const raw = { content: [{ type: "text", text: '{"fields": []}' }], stop_reason: "end_turn" };
    const deps = createTestDeps({ error: new LlmSchemaError("LLM output does not match the expected fields", raw) });

    expect(await processVersion(id, deps)).toMatchObject({ outcome: "retrying", attempt: 1 });

    expect(await getAttempts(id)).toMatchObject([
      { outcome: "failed", error: "LLM output does not match the expected fields", rawResponse: raw },
    ]);
  });

  it("a PDF that cannot be parsed fails the attempt without an attempt row", async () => {
    const id = await insertInvoiceV1();
    await prisma.documentVersion.update({ where: { id }, data: { pdf: new TextEncoder().encode("not a pdf") } });
    const deps = createTestDeps({ outputs: INVOICE_V1 });

    expect(await processVersion(id, deps)).toMatchObject({ outcome: "retrying", attempt: 1 });

    const version = await getVersion(id);
    expect(version).toMatchObject({ status: "queued", parsedText: null });
    expect(version.lastError).toEqual(expect.any(String));
    expect(await getAttempts(id)).toEqual([]);
    expect(deps.llm.calls).toEqual([]);
  });
});
