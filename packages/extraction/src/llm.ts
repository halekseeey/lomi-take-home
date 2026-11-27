import type { DocumentType, ExtractionItem, FieldDef } from "@lomi/core";
import type { Prompt } from "./prompt.js";

/** What to extract: the document type, its expected fields in prompt order, and the parsed text. */
export interface LlmInput {
  type: DocumentType;
  fields: readonly FieldDef[];
  text: string;
}

/** One finished LLM call, with everything the worker stores on the ExtractionAttempt row. */
export interface LlmResult {
  /** Model that answered, as reported by the provider. */
  model: string;
  /** PROMPT_VERSION of the wording that was sent. */
  promptVersion: string;
  /** Exact system and user messages that were sent. */
  prompt: Prompt;
  /** JSON-serialisable response body, stored as `rawResponse` for debugging. */
  raw: unknown;
  /** Exactly one item per expected field, in the order of `LlmInput.fields`. Not yet validated. */
  items: ExtractionItem[];
}

/**
 * A provider that turns document text into one item per expected field. It makes one attempt
 * and never retries: retries are owned by the Postgres attempts counter. Failures throw an
 * LlmError subclass.
 */
export interface LlmClient {
  /** Configured model, known before a call; the attempt row is created with it. */
  readonly model: string;
  extract(input: LlmInput): Promise<LlmResult>;
}
