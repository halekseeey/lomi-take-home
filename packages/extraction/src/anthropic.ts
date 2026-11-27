import Anthropic, { APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk";
import { LlmApiError, LlmSchemaError, LlmTimeoutError } from "./errors.js";
import type { LlmClient, LlmInput, LlmResult } from "./llm.js";
import { extractionJsonSchema, parseExtraction } from "./output-schema.js";
import { PROMPT_VERSION, buildPrompt } from "./prompt.js";

/** Timeout of one LLM call. Kept below the 60 s worker lease from PLAN.md "Worker job". */
export const LLM_TIMEOUT_MS = 45_000;

// Thinking stays on by default on current models and counts toward max_tokens, so leave room
// for it beyond the five or six short entries. A truncated answer fails the schema check.
const MAX_TOKENS = 8192;

/** Request options sent with every call; the SDK's own retries are off. */
export interface AnthropicRequestOptions {
  timeout: number;
  maxRetries: number;
}

/** The part of the Anthropic SDK client that AnthropicLlm uses, so tests can pass a mock. */
export interface AnthropicMessagesClient {
  messages: {
    create(
      body: Anthropic.MessageCreateParamsNonStreaming,
      options: AnthropicRequestOptions,
    ): PromiseLike<Anthropic.Message>;
  };
}

/** `client` defaults to the real SDK client, which reads ANTHROPIC_API_KEY when `apiKey` is unset. */
export interface AnthropicLlmOptions {
  model: string;
  apiKey?: string;
  client?: AnthropicMessagesClient;
}

/**
 * LlmClient backed by one Anthropic Messages call with structured outputs: the answer is JSON
 * constrained to a schema that lists the expected fields.
 */
export class AnthropicLlm implements LlmClient {
  private readonly model: string;
  private readonly client: AnthropicMessagesClient;

  constructor({ model, apiKey, client }: AnthropicLlmOptions) {
    this.model = model;
    this.client = client ?? new Anthropic({ apiKey });
  }

  async extract({ type, fields, text }: LlmInput): Promise<LlmResult> {
    const prompt = buildPrompt(type, fields, text);

    // Structured outputs instead of a forced tool call: current models reject tool_choice
    // "tool" and "any". Effort is low because this is a short, well-specified extraction that
    // must finish well inside LLM_TIMEOUT_MS. No thinking or sampling parameters: temperature
    // does not exist in API version 2026-10-21, and thinking options vary by model and would
    // 400 on some. Retries are off because the Postgres attempts counter owns them; SDK
    // retries would run unrecorded inside one attempt and multiply its duration.
    let message: Anthropic.Message;
    try {
      message = await this.client.messages.create(
        {
          model: this.model,
          max_tokens: MAX_TOKENS,
          system: prompt.system,
          messages: [{ role: "user", content: prompt.user }],
          output_config: {
            effort: "low",
            format: { type: "json_schema", schema: extractionJsonSchema(fields) },
          },
        },
        { timeout: LLM_TIMEOUT_MS, maxRetries: 0 },
      );
    } catch (error) {
      throw toLlmError(error, this.model);
    }

    // The JSON is in the text content; thinking blocks, if any, come before it and are skipped.
    const output = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    if (output.trim() === "") {
      throw new LlmSchemaError(`LLM response has no text output (stop_reason: ${message.stop_reason})`, message);
    }

    let json: unknown;
    try {
      json = JSON.parse(output);
    } catch (error) {
      // A refusal or a max_tokens cut-off can break the JSON; stop_reason says which.
      const detail = error instanceof Error ? error.message : String(error);
      throw new LlmSchemaError(`LLM output is not valid JSON (stop_reason: ${message.stop_reason}): ${detail}`, message);
    }

    const parsed = parseExtraction(json, fields);
    if (!parsed.success) {
      throw new LlmSchemaError(
        `LLM output does not match the expected fields (stop_reason: ${message.stop_reason}):\n${parsed.error}`,
        message,
      );
    }

    return { model: message.model, promptVersion: PROMPT_VERSION, prompt, raw: message, items: parsed.items };
  }
}

/** Maps SDK errors to LlmError subclasses; anything else is a bug and is rethrown unchanged. */
function toLlmError(error: unknown, model: string): unknown {
  if (error instanceof APIConnectionTimeoutError) {
    return new LlmTimeoutError(`LLM call to ${model} timed out after ${LLM_TIMEOUT_MS / 1000} s`, { cause: error });
  }
  if (error instanceof APIError) {
    if (error.status === undefined) {
      return new LlmApiError(`Could not reach the Anthropic API: ${error.message}`, undefined, { cause: error });
    }
    const kind = error.type === null ? "" : ` (${error.type})`;
    return new LlmApiError(
      `Anthropic API error ${error.status}${kind}: ${error.apiMessage ?? error.message}`,
      error.status,
      { cause: error },
    );
  }
  return error;
}
