import type { DocumentType, ExtractedValueDto, Progress, ReviewDto, VersionStatus } from "@lomi/core";

import { reviewedCount, totalCount } from "#src/lib/status.ts";

const TYPE_LABELS: Record<DocumentType, string> = {
  invoice: "Invoice",
  lease: "Lease",
  market_report: "Market report",
};

export function typeLabel(type: DocumentType): string {
  return TYPE_LABELS[type];
}

/** `total_amount` becomes "Total amount". */
export function fieldLabel(field: string): string {
  const spaced = field.replaceAll("_", " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export type ProgressTone = "attention" | "emphasis" | "error" | "done" | "muted";

/** The two counts that can jump to a card. */
export type JumpKind = "pending" | "gaps";

export interface ProgressPart {
  key: string;
  text: string;
  tone: ProgressTone;
  /** Set on the counts that point at cards the reviewer still has to handle. */
  jump?: JumpKind;
  count?: number;
}

/** Work a human still owes: unreviewed values and unreviewed gaps. */
export function reviewLoad(progress: Progress): number {
  return progress.pending + progress.gaps;
}

/** Progress as short phrases, zero counts left out: "2 to review", "3 carried over", "1 gap". */
export function progressParts(progress: Progress): ProgressPart[] {
  const parts: ProgressPart[] = [];
  const total = progress.pending + progress.approved + progress.corrected + progress.carriedOver + progress.gaps;
  if (total > 0 && reviewLoad(progress) === 0) parts.push({ key: "all", text: "All reviewed", tone: "done" });
  if (progress.pending > 0) parts.push({ key: "pending", text: `${progress.pending} to review`, tone: "emphasis", jump: "pending", count: progress.pending });
  if (progress.carriedOver > 0) parts.push({ key: "carried", text: `${progress.carriedOver} carried over`, tone: "done" });
  if (progress.gaps > 0) {
    parts.push({
      key: "gaps",
      text: `${progress.gaps} ${progress.gaps === 1 ? "gap" : "gaps"}`,
      tone: "error",
      jump: "gaps",
      count: progress.gaps,
    });
  }
  if (progress.approved > 0) parts.push({ key: "approved", text: `${progress.approved} approved`, tone: "muted" });
  if (progress.corrected > 0) parts.push({ key: "corrected", text: `${progress.corrected} corrected`, tone: "muted" });
  return parts;
}

/**
 * Progress on a list row: what needs attention ("1 gap · 2 to review", or "All reviewed"), plus
 * the overall progress as a muted summary ("3 of 6 reviewed"). No approved/corrected breakdown.
 */
export function rowProgress(progress: Progress): { parts: ProgressPart[]; summary: string | null } {
  const total = totalCount(progress);
  if (total === 0) return { parts: [], summary: null };
  const parts: ProgressPart[] = [];
  if (progress.gaps > 0) {
    parts.push({
      key: "gaps",
      text: `${progress.gaps} ${progress.gaps === 1 ? "gap" : "gaps"}`,
      tone: "error",
      jump: "gaps",
      count: progress.gaps,
    });
  }
  if (progress.pending > 0) {
    parts.push({ key: "pending", text: `${progress.pending} to review`, tone: "emphasis", jump: "pending", count: progress.pending });
  }
  if (parts.length === 0) parts.push({ key: "all", text: "All reviewed", tone: "done" });
  return { parts, summary: `${reviewedCount(progress)} of ${total} reviewed` };
}

/** Accessible name of a count button, for example "2 values to review, go to next". */
export function jumpLabel(kind: JumpKind, count: number): string {
  return kind === "pending"
    ? `${count} ${count === 1 ? "value" : "values"} to review, go to next`
    : `${count} ${count === 1 ? "gap" : "gaps"}, go to next`;
}

/** Counts for the values on screen, with the same meaning as the API's progress. */
export function progressFromValues(values: readonly ExtractedValueDto[]): Progress {
  const progress: Progress = { pending: 0, approved: 0, corrected: 0, carriedOver: 0, gaps: 0 };
  for (const value of values) {
    if (value.reviewState === "approved") progress.approved += 1;
    else if (value.reviewState === "corrected") progress.corrected += 1;
    else if (value.reviewState === "carried_over") progress.carriedOver += 1;
    else if (value.value === null) progress.gaps += 1;
    else progress.pending += 1;
  }
  return progress;
}

export interface GroupedValues {
  needsReview: ExtractedValueDto[];
  gaps: ExtractedValueDto[];
  done: ExtractedValueDto[];
}

/** Splits values into the three review groups, keeping the API order inside each. */
export function groupValues(values: readonly ExtractedValueDto[]): GroupedValues {
  const groups: GroupedValues = { needsReview: [], gaps: [], done: [] };
  for (const value of values) {
    if (value.reviewState !== "pending") groups.done.push(value);
    else if (value.value === null) groups.gaps.push(value);
    else groups.needsReview.push(value);
  }
  return groups;
}

/** Lower sorts first: failed, then needs a human, then in flight, then done. */
export function attentionRank(status: VersionStatus, progress: Progress | null): number {
  if (status === "failed") return 0;
  if (progress && reviewLoad(progress) > 0) return 1;
  if (status === "queued" || status === "extracting") return 2;
  return 3;
}

/** One line about a review, for example `Approved` or `Corrected to "6126.45"`. */
export function describeReview(review: ReviewDto, isGap: boolean): string {
  if (review.action === "approve") return isGap ? "Confirmed missing" : "Approved";
  return `Corrected to "${review.correctedValue ?? ""}"`;
}
