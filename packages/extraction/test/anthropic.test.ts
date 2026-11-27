import type Anthropic from "@anthropic-ai/sdk";
import { APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk";
import { readFile } from "node:fs/promises";
import { getFields, validateItem } from "@lomi/core";
import { describe, expect, it, vi } from "vitest";
import { textPathFor } from "#scripts/fixture-paths.js";
import {
  AnthropicLlm,
  LLM_TIMEOUT_MS,
  LlmApiError,
  LlmSchemaError,
  LlmTimeoutError,
  MISSING_ENTRY_REASON,
  PROMPT_VERSION,
  buildPrompt,
  extractionJsonSchema,
  type AnthropicMessagesClient,
} from "#src/index.js";

const fields = getFields("invoice");
const text = await readFile(textPathFor("invoice-001.pdf"), "utf8");
const input = { type: "invoice" as const, fields, text };

// Deliberately not in field order: the client must return items in the expected order.
const validOutput = {
  fields: [
    { field: "total_amount", value: "5230.29", evidence: "Total Due: $5,230.29", notFoundReason: null },
    { field: "invoice_number", value: "INV-2025-0847", evidence: "Invoice Number: INV-2025-0847", notFoundReason: null },
    { field: "issue_date", value: "2025-09-14", evidence: "Issue Date: 2025-09-14", notFoundReason: null },
    { field: "due_date", value: "2025-10-14", evidence: "Due Date: 2025-10-14", notFoundReason: null },
    { field: "vendor_name", value: "Meridian Office Supplies LLC", evidence: "MERIDIAN OFFICE SUPPLIES LLC", notFoundReason: null },
  ],
};

/** A Messages API response with the given content blocks. */
function message(content: unknown[], stopReason = "end_turn"): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-test-1",
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 1200, output_tokens: 300 },
  } as unknown as Anthropic.Message;
}

/** A structured-outputs response: the answer serialised as JSON in one text block. */
function jsonMessage(output: unknown): Anthropic.Message {
  return message([{ type: "text", text: JSON.stringify(output), citations: null }]);
}

/** AnthropicLlm over a mocked SDK client that answers with `response` or rejects with it. */
function mockedLlm(response: Anthropic.Message | Error) {
  const create = vi.fn<AnthropicMessagesClient["messages"]["create"]>(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  return { create, llm: new AnthropicLlm({ model: "claude-test", client: { messages: { create } } }) };
}

describe("AnthropicLlm", () => {
  it("parses a valid JSON answer into items in expected-field order", async () => {
    const response = jsonMessage(validOutput);
    const { llm } = mockedLlm(response);

    const result = await llm.extract(input);

    expect(result.model).toBe("claude-test-1");
    expect(result.promptVersion).toBe(PROMPT_VERSION);
    expect(result.prompt).toEqual(buildPrompt("invoice", fields, text));
    expect(result.raw).toBe(response);
    expect(result.items.map((item) => item.field)).toEqual(fields.map((f) => f.field));
    expect(result.items[4]).toEqual(validOutput.fields[0]);
    for (const [i, def] of fields.entries()) {
      expect(validateItem(result.items[i]!, def.type, text).kind).toBe("value");
    }
  });

  it("skips thinking blocks and reads the JSON from the text block", async () => {
    const { llm } = mockedLlm(
      message([
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "text", text: JSON.stringify(validOutput), citations: null },
      ]),
    );
    const { items } = await llm.extract(input);
    expect(items.map((item) => item.value)).toEqual(["INV-2025-0847", "2025-09-14", "2025-10-14", "Meridian Office Supplies LLC", "5230.29"]);
  });

  it("sends one structured-outputs request at low effort, with a 45 s timeout and no SDK retries", async () => {
    const { create, llm } = mockedLlm(jsonMessage(validOutput));

    await llm.extract(input);

    expect(create).toHaveBeenCalledTimes(1);
    const [body, options] = create.mock.calls[0]!;
    expect(options).toEqual({ timeout: LLM_TIMEOUT_MS, maxRetries: 0 });
    expect(LLM_TIMEOUT_MS).toBe(45_000);

    const prompt = buildPrompt("invoice", fields, text);
    expect(body).toEqual({
      model: "claude-test",
      max_tokens: 8192,
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: extractionJsonSchema(fields) },
      },
    });
    for (const absent of ["tools", "tool_choice", "thinking", "temperature", "top_p", "top_k"]) {
      expect(body).not.toHaveProperty(absent);
    }
  });

  it("describes the answer with a schema the structured-outputs API accepts", () => {
    const schema = extractionJsonSchema(fields);
    expect(schema).toMatchObject({
      type: "object",
      required: ["fields"],
      additionalProperties: false,
      properties: {
        fields: {
          type: "array",
          minItems: 1,
          items: {
            properties: {
              field: { type: "string", enum: fields.map((f) => f.field) },
              value: { type: ["string", "null"] },
              evidence: { type: ["string", "null"] },
              notFoundReason: { type: ["string", "null"] },
            },
            required: ["field", "value", "evidence", "notFoundReason"],
            additionalProperties: false,
          },
        },
      },
    });
    // The API rejects maxItems and any minItems other than 0 or 1.
    expect(JSON.stringify(schema)).not.toContain("maxItems");
  });

  it.each([
    ["a value that is not a string", { fields: validOutput.fields.map((f, i) => (i === 0 ? { ...f, value: 5230.29 } : f)) }],
    ["a field name outside the enum", { fields: [...validOutput.fields.slice(1), { ...validOutput.fields[0], field: "tax" }] }],
    ["a repeated field", { fields: [...validOutput.fields, validOutput.fields[0]] }],
    ["no fields array", { items: validOutput.fields }],
  ])("throws LlmSchemaError on %s, keeping the raw response", async (_case, output) => {
    const response = jsonMessage(output);
    const { llm } = mockedLlm(response);

    const error = await llm.extract(input).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LlmSchemaError);
    expect((error as LlmSchemaError).message).toMatch(/^LLM output does not match the expected fields/);
    expect((error as LlmSchemaError).raw).toBe(response);
  });

  it("names the repeated field in the schema error", async () => {
    const { llm } = mockedLlm(jsonMessage({ fields: [...validOutput.fields, validOutput.fields[1]] }));
    await expect(llm.extract(input)).rejects.toThrow('field "invoice_number" appears 2 times');
  });

  it("turns a field the model left out into a gap item and keeps the other fields", async () => {
    const { llm } = mockedLlm(jsonMessage({ fields: validOutput.fields.slice(1) }));

    const { items } = await llm.extract(input);

    expect(items.map((item) => item.field)).toEqual(fields.map((f) => f.field));
    expect(items[4]).toEqual({ field: "total_amount", value: null, evidence: null, notFoundReason: MISSING_ENTRY_REASON });
    expect(MISSING_ENTRY_REASON).toBe("model returned no entry for this field");
    expect(validateItem(items[4]!, "money", text)).toEqual({ kind: "gap", reason: MISSING_ENTRY_REASON });
    for (const [i, def] of fields.slice(0, 4).entries()) {
      expect(validateItem(items[i]!, def.type, text).kind).toBe("value");
    }
  });

  it("throws LlmSchemaError on an empty fields list, so the attempt is retried", async () => {
    const response = jsonMessage({ fields: [] });
    const { llm } = mockedLlm(response);

    const error = await llm.extract(input).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LlmSchemaError);
    expect((error as LlmSchemaError).message).toContain("the model returned no entries");
    expect((error as LlmSchemaError).raw).toBe(response);
  });

  it("keeps the model's own reasons when every entry is present but not found", async () => {
    const notFound = fields.map(({ field }) => ({
      field,
      value: null,
      evidence: null,
      notFoundReason: `The document does not state the ${field}.`,
    }));
    const { llm } = mockedLlm(jsonMessage({ fields: notFound }));

    const { items } = await llm.extract(input);

    expect(items).toEqual(notFound);
    for (const [i, def] of fields.entries()) {
      expect(validateItem(items[i]!, def.type, text)).toEqual({
        kind: "gap",
        reason: `The document does not state the ${def.field}.`,
      });
    }
  });

  it("throws LlmSchemaError with the stop reason when the JSON is cut off", async () => {
    const truncated = JSON.stringify(validOutput).slice(0, 80);
    const response = message([{ type: "text", text: truncated, citations: null }], "max_tokens");
    const { llm } = mockedLlm(response);

    const error = await llm.extract(input).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LlmSchemaError);
    expect((error as Error).message).toMatch(/^LLM output is not valid JSON \(stop_reason: max_tokens\): /);
    expect((error as LlmSchemaError).raw).toBe(response);
  });

  it("throws LlmSchemaError when the response has no text output", async () => {
    const response = message([{ type: "thinking", thinking: "", signature: "sig" }], "refusal");
    const { llm } = mockedLlm(response);
    await expect(llm.extract(input)).rejects.toThrow(
      new LlmSchemaError("LLM response has no text output (stop_reason: refusal)", response),
    );
  });

  it("throws LlmTimeoutError when the SDK times out", async () => {
    const { llm } = mockedLlm(new APIConnectionTimeoutError());

    const error = await llm.extract(input).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LlmTimeoutError);
    expect((error as Error).message).toBe("LLM call to claude-test timed out after 45 s");
  });

  it("throws LlmApiError with status and the API's message on an HTTP error", async () => {
    const sdkError = APIError.generate(
      400,
      {
        type: "error",
        error: { type: "invalid_request_error", message: 'tool_choice: type "tool" and "any" are not supported for this model.' },
      },
      undefined,
      new Headers(),
    );
    const { llm } = mockedLlm(sdkError);

    const error = await llm.extract(input).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LlmApiError);
    expect((error as LlmApiError).status).toBe(400);
    expect((error as Error).message).toBe(
      'Anthropic API error 400 (invalid_request_error): tool_choice: type "tool" and "any" are not supported for this model.',
    );
  });

  it("rethrows errors that do not come from the SDK unchanged", async () => {
    const bug = new TypeError("boom");
    const { llm } = mockedLlm(bug);
    await expect(llm.extract(input)).rejects.toBe(bug);
  });
});
