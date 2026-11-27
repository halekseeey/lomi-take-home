import { FakeLlm, type LlmInput, type LlmResult } from "@lomi/extraction";
import { enqueueExtraction } from "@lomi/queue";
import { describe, expect, it } from "vitest";
import { INVOICE_V1 } from "./fake-outputs.js";
import {
  createTestDeps,
  getAttempts,
  getValues,
  getVersion,
  insertInvoiceV1,
  pendingJobIds,
  startWorker,
  waitForStatus,
} from "./helpers.js";

/** Fails its first call with the configured error, then answers normally. */
class FailsOnceLlm extends FakeLlm {
  override async extract(input: LlmInput): Promise<LlmResult> {
    try {
      return await super.extract(input);
    } finally {
      this.error = undefined;
    }
  }
}

describe("extraction worker (BullMQ)", () => {
  it("retries a throwing LLM with the configured delays, then fails the version after 3 attempts", async () => {
    const id = await insertInvoiceV1();
    const deps = createTestDeps({ error: new Error("Anthropic API error 529 (overloaded_error): Overloaded") });
    startWorker(deps);

    await enqueueExtraction(deps.queue, id);
    await waitForStatus(id, "failed");

    expect(await getVersion(id)).toMatchObject({
      attempts: 3,
      leaseUntil: null,
      lastError: "Anthropic API error 529 (overloaded_error): Overloaded",
    });
    const attempts = await getAttempts(id);
    expect(attempts.map((a) => [a.attempt, a.outcome, a.error])).toEqual([
      [1, "failed", "Anthropic API error 529 (overloaded_error): Overloaded"],
      [2, "failed", "Anthropic API error 529 (overloaded_error): Overloaded"],
      [3, "failed", "Anthropic API error 529 (overloaded_error): Overloaded"],
    ]);
    // Each retry waited for its delay (50 ms, then 100 ms) after the previous attempt ended.
    const gap = (n: number) => (attempts[n]?.startedAt.getTime() ?? 0) - (attempts[n - 1]?.finishedAt?.getTime() ?? 0);
    expect(gap(1)).toBeGreaterThanOrEqual(40);
    expect(gap(2)).toBeGreaterThanOrEqual(90);
    expect(deps.llm.calls).toHaveLength(3);
    expect(await pendingJobIds(deps.queue)).toEqual([]);
  });

  it("a version whose first attempt fails is extracted by attempt 2", async () => {
    const id = await insertInvoiceV1();
    const deps = createTestDeps(new FailsOnceLlm({ outputs: INVOICE_V1, error: new Error("connection reset") }));
    startWorker(deps);

    await enqueueExtraction(deps.queue, id);
    await waitForStatus(id, "extracted");

    expect(await getVersion(id)).toMatchObject({ attempts: 2, lastError: null });
    expect((await getAttempts(id)).map((a) => [a.attempt, a.outcome, a.error])).toEqual([
      [1, "failed", "connection reset"],
      [2, "succeeded", null],
    ]);
    expect(await getValues(id)).toHaveLength(5);
  });
});
