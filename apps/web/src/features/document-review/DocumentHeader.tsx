import type { Progress, VersionSummary } from "@lomi/core";
import { Breadcrumb } from "#src/components/Breadcrumb.tsx";
import { DeleteDocumentDialog } from "#src/components/DeleteDocumentDialog.tsx";
import { PageHeader } from "#src/components/PageHeader.tsx";
import { ProgressText } from "#src/components/ProgressText.tsx";
import { StatusBadge } from "#src/components/StatusBadge.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#src/components/ui/select.tsx";
import { Skeleton } from "#src/components/ui/skeleton.tsx";
import { UPLOAD_BUTTON_WIDTH, UploadVersionDialog } from "#src/features/documents/UploadDialogs.tsx";
import type { JumpKind } from "#src/lib/format.ts";

/** The header counts, which receive focus once nothing is left to review. */
export const PROGRESS_COUNTS_ID = "progress-counts";

const STATUS_WORDS: Record<VersionSummary["status"], string> = {
  queued: "queued",
  extracting: "extracting",
  extracted: "extracted",
  failed: "failed",
};

/** The header while the document loads or failed to load: same rows, so nothing moves when it arrives. */
export function DocumentHeaderPlaceholder({ title }: { title?: string }) {
  return (
    <PageHeader
      breadcrumb={
        <Breadcrumb
          items={[
            { label: "Documents", to: "/" },
            { label: title ?? <Skeleton aria-hidden="true" className="h-6 w-48" /> },
          ]}
        />
      }
    />
  );
}

interface DocumentHeaderProps {
  documentId: string;
  title: string;
  versions: VersionSummary[];
  shown: VersionSummary;
  /** Progress of the shown version; null unless it is extracted. */
  progress: Progress | null;
  onSelectVersion: (version: string) => void;
  onJump: (kind: JumpKind) => void;
  onDeleted: () => void;
}

/**
 * Left column, row 1: "Documents / title". Row 2: the status, the version switcher, then the
 * counts, which jump to the next card of their kind. Right column: Delete, then Upload new version.
 */
export function DocumentHeader({ documentId, title, versions, shown, progress, onSelectVersion, onJump, onDeleted }: DocumentHeaderProps) {
  const nextVersion = Math.max(0, ...versions.map((v) => v.version)) + 1;
  return (
    <PageHeader
      breadcrumb={
        <Breadcrumb
          items={[
            { label: "Documents", to: "/" },
            { label: title, fullLabel: title },
          ]}
        />
      }
      summary={
        <>
          <StatusBadge status={shown.status} attempts={shown.attempts} />
          <Select value={String(shown.version)} onValueChange={onSelectVersion}>
            <SelectTrigger aria-label="Version" className="h-7 py-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {versions
                .toSorted((a, b) => b.version - a.version)
                .map((v) => (
                  <SelectItem key={v.id} value={String(v.version)}>
                    v{v.version} · {STATUS_WORDS[v.status]}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {progress && <ProgressText progress={progress} compact id={PROGRESS_COUNTS_ID} tabIndex={-1} onJump={onJump} />}
        </>
      }
      actions={
        <>
          <DeleteDocumentDialog documentId={documentId} title={title} variant="outline" size="default" onDeleted={onDeleted} />
          <UploadVersionDialog documentId={documentId} title={title} nextVersion={nextVersion} variant="default" size="default" className={UPLOAD_BUTTON_WIDTH} />
        </>
      }
    />
  );
}
