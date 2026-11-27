import type { VersionStatus } from "@lomi/core";

import { Badge } from "#src/components/ui/badge.tsx";

/** Extraction status as a pill; always written as text, never colour alone. */
export function StatusBadge({ status, attempts }: { status: VersionStatus; attempts: number }) {
  switch (status) {
    case "queued":
      return <Badge variant="muted">Queued</Badge>;
    case "extracting":
      return (
        <Badge variant="muted">
          <span aria-hidden="true" className="size-2 rounded-full bg-foreground motion-safe:animate-pulse" />
          Extracting · attempt {attempts}
        </Badge>
      );
    case "extracted":
      return <Badge variant="outline">Extracted</Badge>;
    case "failed":
      return <Badge variant="error">Failed</Badge>;
  }
}
