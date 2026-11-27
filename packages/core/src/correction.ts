import type { FieldType } from "./fields.js";
import { isValidFormat } from "./validate.js";

const HINTS: Readonly<Record<FieldType, { hint: string; error: string } | null>> = {
  date: { hint: "Format: YYYY-MM-DD", error: "Use the format YYYY-MM-DD" },
  money: { hint: "Format: plain decimal like 5230.29", error: "Use a plain decimal like 5230.29 (up to 2 decimals)" },
  percent: { hint: "Format: plain decimal like 4.2", error: "Use a plain decimal like 4.2, without a % sign" },
  number: { hint: "Format: plain number like 24", error: "Use a plain number like 24" },
  string: null,
};

/** The format a corrected value must have, for the hint under the field; null when any text is fine. */
export function formatHint(type: FieldType): string | null {
  return HINTS[type]?.hint ?? null;
}

/**
 * Why a corrected value is not acceptable, or null when it is. A correction must pass the same
 * format check as an LLM value, after trimming.
 */
export function correctionError(type: FieldType, value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "Enter a value";
  if (isValidFormat(trimmed, type)) return null;
  return HINTS[type]?.error ?? "Enter a value";
}
