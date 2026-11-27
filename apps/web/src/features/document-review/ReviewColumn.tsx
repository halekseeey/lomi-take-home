import type { DocumentDetail } from "@lomi/core";

import { ValueCard } from "#src/components/ValueCard.tsx";
import { groupValues } from "#src/lib/format.ts";

interface ReviewColumnProps {
  detail: DocumentDetail;
  readOnly: boolean;
  /** The card a jump just landed on; it shows a short ring. */
  highlightedId: string | null;
  onReviewed: (valueId: string) => void;
}

/**
 * One flat list, no section headings: unreviewed gaps, then pending values, then everything
 * done. The API's field order is kept inside each group, so a card only moves when its state does.
 */
export function ReviewColumn({ detail, readOnly, highlightedId, onReviewed }: ReviewColumnProps) {
  const { gaps, needsReview, done } = groupValues(detail.values);
  const ordered = [...gaps, ...needsReview, ...done];
  const comparedTo = detail.version.comparedToVersion;

  if (ordered.length === 0) {
    return <p className="text-sm text-muted-foreground">No values were extracted from this version.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      {ordered.map((value) => (
        <ValueCard
          key={value.id}
          value={value}
          comparedTo={comparedTo}
          readOnly={readOnly}
          documentId={detail.id}
          version={detail.version.version}
          highlighted={value.id === highlightedId}
          onReviewed={onReviewed}
        />
      ))}
    </div>
  );
}
