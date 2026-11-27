import { setTimeout as sleep } from "node:timers/promises";
import type { ExtractionItem } from "@lomi/core";
import type { LlmClient, LlmInput, LlmResult } from "./llm.js";
import { PROMPT_VERSION, buildPrompt } from "./prompt.js";

/** Model name FakeLlm reports, so stored attempts show that no real provider answered. */
export const FAKE_MODEL = "fake";

/** Reason FakeLlm gives for a field that has no configured output. */
export const FAKE_NOT_CONFIGURED = "no fake output configured for this field";

/** Canned answer for one field; `notFoundReason` defaults to null. */
export interface FakeOutput {
  value: string | null;
  evidence: string | null;
  notFoundReason?: string | null;
}

/** Behaviour of a FakeLlm; every option can also be changed between calls. */
export interface FakeLlmOptions {
  /** Answers by field name. Fields without an entry come back as gaps. */
  outputs?: Readonly<Record<string, FakeOutput>>;
  /** Thrown from extract, after the delay. */
  error?: Error;
  /** Milliseconds extract waits before answering or throwing. */
  delayMs?: number;
}

/**
 * Deterministic LlmClient for tests: returns the configured outputs unvalidated (so tests can
 * feed fabricated evidence to validateItem), and never touches the network.
 */
export class FakeLlm implements LlmClient {
  readonly model = FAKE_MODEL;
  outputs: Readonly<Record<string, FakeOutput>>;
  error: Error | undefined;
  delayMs: number;
  /** Inputs of every extract call, in order, including calls that threw. */
  readonly calls: LlmInput[] = [];

  constructor({ outputs = {}, error, delayMs = 0 }: FakeLlmOptions = {}) {
    this.outputs = outputs;
    this.error = error;
    this.delayMs = delayMs;
  }

  async extract(input: LlmInput): Promise<LlmResult> {
    this.calls.push(input);
    if (this.delayMs > 0) await sleep(this.delayMs);
    if (this.error) throw this.error;

    const items: ExtractionItem[] = input.fields.map(({ field }) => {
      const out = this.outputs[field];
      if (!out) return { field, value: null, evidence: null, notFoundReason: FAKE_NOT_CONFIGURED };
      return { field, value: out.value, evidence: out.evidence, notFoundReason: out.notFoundReason ?? null };
    });

    return {
      model: FAKE_MODEL,
      promptVersion: PROMPT_VERSION,
      prompt: buildPrompt(input.type, input.fields, input.text),
      raw: { fields: items },
      items,
    };
  }
}
