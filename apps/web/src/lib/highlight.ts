export interface TextRange {
  start: number;
  end: number;
}

function escapeRegExp(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The stored quote is normalised (curly quotes became straight), the document text is not.
function allowTypographicQuotes(escapedWord: string): string {
  return escapedWord.replaceAll("'", "['\u2018\u2019]").replaceAll('"', '["\u201C\u201D]');
}

/**
 * Finds the first place in `text` where the words of `quote` appear in order, separated by any
 * run of whitespace. PDF text breaks lines anywhere, so a quote can span a line break.
 */
export function findQuote(text: string, quote: string): TextRange | null {
  const words = quote.split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const pattern = words.map((word) => allowTypographicQuotes(escapeRegExp(word))).join("\\s+");
  const match = new RegExp(pattern).exec(text);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}
