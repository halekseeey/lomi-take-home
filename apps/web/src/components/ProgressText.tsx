import type { Progress } from "@lomi/core";
import { Fragment } from "react";
import type * as React from "react";

import { jumpLabel, progressParts, rowProgress, type JumpKind, type ProgressTone } from "#src/lib/format.ts";
import { cn } from "#src/lib/utils.ts";

const toneClasses: Record<ProgressTone, string> = {
  emphasis: "rounded bg-attention-soft px-1.5 py-0.5 font-semibold text-attention-text",
  attention: "font-medium text-attention-text",
  error: "rounded px-1 font-medium text-error-text",
  done: "font-medium text-done-text",
  muted: "text-muted-foreground",
};

interface ProgressTextProps extends Omit<React.ComponentProps<"span">, "children"> {
  progress: Progress | null;
  /** When set, the "to review" and "gaps" counts above zero are buttons that call this. */
  onJump?: (kind: JumpKind) => void;
  /** List-row form: what needs attention plus a muted "3 of 6 reviewed", without the breakdown. */
  compact?: boolean;
}

/** "2 to review · 3 carried over · 1 gap", with the work left for a human standing out. */
export function ProgressText({ progress, className, onJump, compact = false, ...rest }: ProgressTextProps) {
  if (!progress) return <span {...rest} className={cn("text-sm text-muted-foreground", className)}>Not extracted yet</span>;
  const { parts, summary } = compact ? rowProgress(progress) : { parts: progressParts(progress), summary: null };
  if (parts.length === 0) return <span {...rest} className={cn("text-sm text-muted-foreground", className)}>No values</span>;
  return (
    <span {...rest} className={cn("text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}>
      {parts.map((part, index) => (
        <Fragment key={part.key}>
          {index > 0 && <span className="text-muted-foreground"> · </span>}
          {onJump && part.jump && part.count ? (
            <JumpButton kind={part.jump} count={part.count} tone={part.tone} text={part.text} onJump={onJump} />
          ) : (
            <span className={toneClasses[part.tone]}>{part.text}</span>
          )}
        </Fragment>
      ))}
      {summary && (
        <>
          <span aria-hidden="true" className="text-muted-foreground"> · </span>
          <span className="text-muted-foreground">{summary}</span>
        </>
      )}
    </span>
  );
}

function JumpButton({
  kind,
  count,
  tone,
  text,
  onJump,
}: {
  kind: JumpKind;
  count: number;
  tone: ProgressTone;
  text: string;
  onJump: (kind: JumpKind) => void;
}) {
  return (
    <button
      type="button"
      aria-label={jumpLabel(kind, count)}
      onClick={() => onJump(kind)}
      className={cn(
        toneClasses[tone],
        "underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      {text}
    </button>
  );
}
