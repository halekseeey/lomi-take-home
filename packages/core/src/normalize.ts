const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B]/g;
const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F]/g;

/**
 * Canonical form for comparing PDF text, quotes and values: Unicode NFKC, curly quotes to
 * straight, every whitespace run to one space, trimmed. Case is kept.
 */
export function normalize(s: string): string {
  return s
    .normalize("NFKC")
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(/\s+/g, " ")
    .trim();
}
