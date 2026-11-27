import type { FieldType } from "./fields.js";
import { normalize } from "./normalize.js";

/** A plain decimal ("5230.29", "-4.2", "1,234.5", "$5,230.290", "4.2%") as sign, digits and fraction, or null. */
function parseDecimal(s: string): string | null {
  const cleaned = s.replace(/[\s,$€£%]/g, "");
  const match = /^([-+]?)(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) return null;
  const [, sign = "", whole = "", fraction = ""] = match;
  const digits = whole.replace(/^0+(?=\d)/, "");
  const decimals = fraction.replace(/0+$/, "");
  const isZero = digits === "0" && decimals === "";
  return `${sign === "-" && !isZero ? "-" : ""}${digits}${decimals ? `.${decimals}` : ""}`;
}

/**
 * True when two values mean the same for their field type: money, number and percent as numbers
 * (5230.29 = 5230.290), dates as YYYY-MM-DD after trimming, strings after normalize(). Numbers
 * are compared as decimal strings, so there is no floating point rounding. A value that is not a
 * number for a numeric type falls back to comparing normalized text.
 */
export function sameValue(fieldType: FieldType, a: string, b: string): boolean {
  switch (fieldType) {
    case "money":
    case "number":
    case "percent": {
      const x = parseDecimal(a);
      const y = parseDecimal(b);
      return x !== null && y !== null ? x === y : normalize(a) === normalize(b);
    }
    case "date":
      return a.trim() === b.trim();
    case "string":
      return normalize(a) === normalize(b);
  }
}
