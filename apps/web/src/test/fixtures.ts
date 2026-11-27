import type { DocumentDetail, ExtractedValueDto, ReviewDto, VersionSummary } from "@lomi/core";

const CREATED_AT = "2026-11-27T10:00:00.000Z";

export function makeReview(overrides: Partial<ReviewDto> = {}): ReviewDto {
  return {
    id: "review-1",
    action: "approve",
    correctedValue: null,
    note: null,
    carriedFromReviewId: null,
    createdAt: CREATED_AT,
    ...overrides,
  };
}

export function makeValue(overrides: Partial<ExtractedValueDto> & Pick<ExtractedValueDto, "id" | "field">): ExtractedValueDto {
  const value = "value" in overrides ? (overrides.value ?? null) : "sample";
  return {
    fieldType: "string",
    value,
    effectiveValue: value,
    evidence: null,
    gapReason: null,
    carry: "first",
    reviewState: "pending",
    review: null,
    previous: null,
    ...overrides,
  };
}

export function makeVersion(version: number, overrides: Partial<VersionSummary> = {}): VersionSummary {
  return {
    id: `ver-${version}`,
    version,
    status: "extracted",
    attempts: 1,
    lastError: null,
    fileName: `doc.v${version}.pdf`,
    createdAt: CREATED_AT,
    ...overrides,
  };
}

export function makeDetail(
  version: VersionSummary,
  values: ExtractedValueDto[],
  comparedToVersion: number | null = null,
): DocumentDetail {
  return { id: "doc-1", type: "invoice", title: "Invoice 001", version: { ...version, comparedToVersion }, values };
}
