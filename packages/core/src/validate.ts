import { z } from "zod";
import type { FieldType } from "./fields.js";
import { normalize } from "./normalize.js";

/** What the LLM returns for each expected field. */
export const extractionItemSchema = z.object({
  field: z.string(),
  value: z.string().nullable(),
  evidence: z.string().nullable(),
  notFoundReason: z.string().nullable(),
});
/** One LLM answer for one field; `value: null` means the LLM found nothing. */
export type ExtractionItem = z.infer<typeof extractionItemSchema>;

/** Outcome of validateItem: a value backed by a verified quote, or a gap with a reason. */
export type ValidationResult =
  | { kind: "value"; value: string; evidence: string }
  | { kind: "gap"; reason: string };

const DECIMAL = /^-?\d+(?:\.\d+)?$/;

/**
 * Value formats the prompt asks for: date `2025-10-14` (a real calendar day), money `5230.29`,
 * percent `4.2`, number `24`, string any non-blank text.
 */
export const valueFormatSchemas: Readonly<Record<FieldType, z.ZodType<string>>> = {
  date: z.iso.date(),
  money: z.string().regex(/^-?\d+(?:\.\d{1,2})?$/),
  percent: z.string().regex(DECIMAL),
  number: z.string().regex(DECIMAL),
  string: z.string().regex(/\S/),
};

/** True when the value matches the format for its field type. */
export function isValidFormat(value: string, type: FieldType): boolean {
  return valueFormatSchemas[type].safeParse(value).success;
}

const MIN_EVIDENCE_LENGTH = 3;

/**
 * Turns one LLM item into a value or a gap. Checks run in the order of the table in PLAN.md
 * "Evidence, gaps and carry-over"; the first failing check gives the reason. On success,
 * value and evidence are returned normalised.
 */
export function validateItem(
  item: ExtractionItem,
  fieldType: FieldType,
  versionText: string,
): ValidationResult {
  if (item.value === null) {
    const reason = item.notFoundReason === null ? "" : normalize(item.notFoundReason);
    return gap(reason || "not found in document");
  }

  const evidence = item.evidence === null ? "" : normalize(item.evidence);
  if (evidence.length < MIN_EVIDENCE_LENGTH) return gap("no evidence quoted");

  if (!normalize(versionText).includes(evidence)) {
    return gap("quoted evidence does not appear in the document text");
  }

  const value = normalize(item.value);
  if (!isValidFormat(value, fieldType)) return gap(`value has invalid format for type ${fieldType}`);

  if (!isGrounded(value, evidence, fieldType)) return gap("value not supported by the quoted evidence");

  return { kind: "value", value, evidence };
}

function gap(reason: string): ValidationResult {
  return { kind: "gap", reason };
}

/** Cheap check that a true quote was not paired with a made-up value. */
function isGrounded(value: string, evidence: string, type: FieldType): boolean {
  switch (type) {
    case "string":
      return evidence.toLowerCase().includes(value.toLowerCase());
    case "date":
      return evidence.includes(value.slice(0, 4));
    case "money":
    case "number":
    case "percent":
      return digitsOf(evidence).includes(significantDigits(value));
  }
}

function digitsOf(s: string): string {
  return s.replace(/\D/g, "");
}

/** "5230.00" -> "5230", "4.20" -> "42": the quote may omit trailing zeros ("$5,230", "4.2%"). */
function significantDigits(decimal: string): string {
  let s = decimal.replace(/^-/, "");
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return digitsOf(s);
}
