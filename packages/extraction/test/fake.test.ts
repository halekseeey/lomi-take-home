import { getFields } from "@lomi/core";
import { describe, expect, it } from "vitest";
import {
  FAKE_MODEL,
  FAKE_NOT_CONFIGURED,
  FakeLlm,
  LlmTimeoutError,
  PROMPT_VERSION,
  buildPrompt,
} from "#src/index.js";

const fields = getFields("invoice");
const text = "Invoice Number: INV-2025-0847\nTotal Due: $5,230.29";
const input = { type: "invoice" as const, fields, text };

describe("FakeLlm", () => {
  it("returns the configured outputs and a gap for every other field, in field order", async () => {
    const llm = new FakeLlm({
      outputs: {
        total_amount: { value: "5230.29", evidence: "Total Due: $5,230.29" },
        invoice_number: { value: "INV-2025-0847", evidence: "Invoice Number: INV-2025-0847" },
        due_date: { value: null, evidence: null, notFoundReason: "no due date in the text" },
      },
    });

    const result = await llm.extract(input);

    expect(result.model).toBe(FAKE_MODEL);
    expect(result.promptVersion).toBe(PROMPT_VERSION);
    expect(result.prompt).toEqual(buildPrompt("invoice", fields, text));
    expect(result.raw).toEqual({ fields: result.items });
    expect(result.items).toEqual([
      { field: "invoice_number", value: "INV-2025-0847", evidence: "Invoice Number: INV-2025-0847", notFoundReason: null },
      { field: "issue_date", value: null, evidence: null, notFoundReason: FAKE_NOT_CONFIGURED },
      { field: "due_date", value: null, evidence: null, notFoundReason: "no due date in the text" },
      { field: "vendor_name", value: null, evidence: null, notFoundReason: FAKE_NOT_CONFIGURED },
      { field: "total_amount", value: "5230.29", evidence: "Total Due: $5,230.29", notFoundReason: null },
    ]);
  });

  it("returns fabricated evidence as given, so validation is left to the caller", async () => {
    const llm = new FakeLlm({ outputs: { total_amount: { value: "9999.00", evidence: "Total Due: $9,999.00" } } });
    const { items } = await llm.extract(input);
    expect(items[4]).toMatchObject({ value: "9999.00", evidence: "Total Due: $9,999.00" });
  });

  it("throws the configured error and records the call", async () => {
    const error = new LlmTimeoutError("LLM call to fake timed out after 45 s");
    const llm = new FakeLlm({ error });

    await expect(llm.extract(input)).rejects.toBe(error);
    expect(llm.calls).toEqual([input]);
  });

  it("can be reconfigured between calls, e.g. to fail once and then succeed", async () => {
    const llm = new FakeLlm({ error: new Error("first attempt fails") });
    await expect(llm.extract(input)).rejects.toThrow("first attempt fails");

    llm.error = undefined;
    await expect(llm.extract(input)).resolves.toMatchObject({ model: FAKE_MODEL });
    expect(llm.calls).toHaveLength(2);
  });

  it("waits the configured delay before answering or throwing", async () => {
    const answering = new FakeLlm({ delayMs: 50 });
    let started = performance.now();
    await answering.extract(input);
    expect(performance.now() - started).toBeGreaterThanOrEqual(45);

    const throwing = new FakeLlm({ delayMs: 50, error: new Error("late failure") });
    started = performance.now();
    await expect(throwing.extract(input)).rejects.toThrow("late failure");
    expect(performance.now() - started).toBeGreaterThanOrEqual(45);
  });
});
