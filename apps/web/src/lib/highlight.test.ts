import { describe, expect, it } from "vitest";

import { findQuote } from "./highlight.ts";

describe("findQuote", () => {
  it("matches a quote across a line break and extra spaces", () => {
    const text = "Total Due:\n      $5,230.29\nThank you";
    const range = findQuote(text, "Total Due: $5,230.29");
    expect(range && text.slice(range.start, range.end)).toBe("Total Due:\n      $5,230.29");
  });

  it("treats regex characters in the quote as plain text", () => {
    const text = "Fee (USD) is $5.00 + tax [see note]";
    const range = findQuote(text, "Fee (USD) is $5.00 + tax [see note]");
    expect(range).toEqual({ start: 0, end: text.length });
    expect(findQuote("Fee 5x00", "5.00")).toBeNull();
  });

  it("matches curly quotes in the text against straight quotes in the quote", () => {
    const text = "the \u201CLandlord\u201D shall";
    expect(findQuote(text, 'the "Landlord" shall')).toEqual({ start: 0, end: text.length });
  });

  it("returns null when the quote is absent or empty", () => {
    expect(findQuote("some text", "other")).toBeNull();
    expect(findQuote("some text", "   ")).toBeNull();
  });
});
