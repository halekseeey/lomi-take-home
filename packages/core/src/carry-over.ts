import type { CarryKind, ReviewState } from "./enums.js";
import { normalize } from "./normalize.js";
import type { ValidationResult } from "./validate.js";

/** A value of the previous extracted version, as stored. `value: null` is a gap. */
export interface PreviousValue {
  id: string;
  field: string;
  value: string | null;
  evidence: string | null;
  reviewState: ReviewState;
}

/** How one field of the version being extracted relates to the previous extracted version. */
export interface CarryDecision {
  carry: CarryKind;
  previousValueId: string | null;
  /** Copy the previous value's latest review onto this value (reviewState carried_over). */
  carryReview: boolean;
}

/**
 * Carry-over decision per field, following PLAN.md "diffAgainstPrevious". Unchanged = same
 * normalised value and the previous quote still appears in the text being extracted; gaps on
 * both sides are unchanged, a gap on one side only is changed. Empty `prevValues` = no previous version.
 */
export function diffAgainstPrevious(
  prevValues: readonly PreviousValue[],
  newResults: Readonly<Record<string, ValidationResult>>,
  newText: string,
): Record<string, CarryDecision> {
  const prevByField = new Map(prevValues.map((prev) => [prev.field, prev]));
  const text = normalize(newText);
  const decisions: Record<string, CarryDecision> = {};

  for (const [field, result] of Object.entries(newResults)) {
    const prev = prevByField.get(field);
    if (!prev) {
      decisions[field] = { carry: "first", previousValueId: null, carryReview: false };
      continue;
    }
    const carry: CarryKind = isUnchanged(prev, result, text) ? "unchanged" : "changed";
    decisions[field] = {
      carry,
      previousValueId: prev.id,
      carryReview: carry === "unchanged" && prev.reviewState !== "pending",
    };
  }
  return decisions;
}

function isUnchanged(prev: PreviousValue, result: ValidationResult, normalizedText: string): boolean {
  if (prev.value === null || result.kind === "gap") return prev.value === null && result.kind === "gap";
  return (
    normalize(result.value) === normalize(prev.value) &&
    prev.evidence !== null &&
    normalizedText.includes(normalize(prev.evidence))
  );
}
