import { AnthropicLlm } from "./anthropic.js";
import { FakeLlm } from "./fake.js";
import type { LlmClient } from "./llm.js";

/**
 * Delay of the FakeLlm that LLM_PROVIDER=fake returns. It keeps a version in `extracting` long
 * enough for the end-to-end tests to kill or flush the stack mid-extraction.
 */
export const FAKE_LLM_DELAY_MS = 10_000;

/** Environment variables createLlmClient reads; `process.env` fits. */
export type LlmEnv = Readonly<Record<string, string | undefined>>;

/**
 * The LlmClient selected by LLM_PROVIDER: "anthropic" needs ANTHROPIC_API_KEY and LLM_MODEL,
 * "fake" returns a FakeLlm that answers every field with a gap after FAKE_LLM_DELAY_MS. Throws on any other value or a
 * missing variable, so a misconfigured worker fails at boot rather than on the first job.
 */
export function createLlmClient(env: LlmEnv): LlmClient {
  const provider = env.LLM_PROVIDER;
  switch (provider) {
    case "anthropic":
      return new AnthropicLlm({ model: required(env, "LLM_MODEL"), apiKey: required(env, "ANTHROPIC_API_KEY") });
    case "fake":
      return new FakeLlm({ delayMs: FAKE_LLM_DELAY_MS });
    default:
      throw new Error(`LLM_PROVIDER must be "anthropic" or "fake", got ${provider === undefined ? "nothing" : `"${provider}"`}`);
  }
}

function required(env: LlmEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} must be set when LLM_PROVIDER is "anthropic"`);
  return value;
}
