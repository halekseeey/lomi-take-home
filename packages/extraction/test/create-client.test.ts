import { describe, expect, it } from "vitest";
import { AnthropicLlm, FAKE_LLM_DELAY_MS, FakeLlm, createLlmClient } from "#src/index.js";

// Placeholder values only; constructing the SDK client makes no request.
const anthropicEnv = { LLM_PROVIDER: "anthropic", LLM_MODEL: "claude-test", ANTHROPIC_API_KEY: "sk-test" };

describe("createLlmClient", () => {
  it('returns AnthropicLlm for LLM_PROVIDER "anthropic"', () => {
    expect(createLlmClient(anthropicEnv)).toBeInstanceOf(AnthropicLlm);
  });

  it('returns FakeLlm for LLM_PROVIDER "fake", without needing a key or model', () => {
    const llm = createLlmClient({ LLM_PROVIDER: "fake" });
    expect(llm).toBeInstanceOf(FakeLlm);
    expect((llm as FakeLlm).delayMs).toBe(FAKE_LLM_DELAY_MS);
  });

  it.each(["LLM_MODEL", "ANTHROPIC_API_KEY"])("rejects the anthropic provider without %s", (name) => {
    expect(() => createLlmClient({ ...anthropicEnv, [name]: " " })).toThrow(
      `${name} must be set when LLM_PROVIDER is "anthropic"`,
    );
  });

  it("rejects a missing or unknown LLM_PROVIDER", () => {
    expect(() => createLlmClient({})).toThrow('LLM_PROVIDER must be "anthropic" or "fake", got nothing');
    expect(() => createLlmClient({ LLM_PROVIDER: "openai" })).toThrow(
      'LLM_PROVIDER must be "anthropic" or "fake", got "openai"',
    );
  });
});
