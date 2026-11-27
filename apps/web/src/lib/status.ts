import type { ExtractedValueDto, Progress, VersionStatus } from "@lomi/core";

/**
 * The one colour rule of the app, used by document rows, value cards and the header counts:
 * error (red) = a failure or an unreviewed gap, attention (amber) = a value that needs review,
 * done (green) = reviewed, neutral (grey) = nothing to review yet.
 */
export type StatusTone = "error" | "attention" | "done" | "neutral";

/** Background class of the stripe on the left edge of a row or card. */
export const stripeClass: Record<StatusTone, string> = {
  error: "bg-error-edge",
  attention: "bg-attention-edge",
  done: "bg-done-edge",
  neutral: "bg-muted-foreground/40",
};

/** State of one value: a pending gap is red, any other pending value amber, a reviewed one green. */
export function valueTone(value: Pick<ExtractedValueDto, "value" | "reviewState">): StatusTone {
  if (value.reviewState !== "pending") return "done";
  return value.value === null ? "error" : "attention";
}

/** State of a document from its latest version and the progress of its latest extracted version. */
export function documentTone(status: VersionStatus, progress: Progress | null): StatusTone {
  if (status === "failed") return "error";
  if (status !== "extracted" || !progress) return "neutral";
  if (progress.gaps > 0) return "error";
  if (progress.pending > 0) return "attention";
  return reviewedCount(progress) > 0 ? "done" : "neutral";
}

/** Values that need no more human work: approved, corrected and carried over (confirmed gaps count as approved). */
export function reviewedCount(progress: Progress): number {
  return progress.approved + progress.corrected + progress.carriedOver;
}

export function totalCount(progress: Progress): number {
  return reviewedCount(progress) + progress.pending + progress.gaps;
}
