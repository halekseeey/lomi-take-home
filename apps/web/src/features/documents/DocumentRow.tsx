import type { DocumentList } from "@lomi/core";
import { motion } from "motion/react";
import { Link } from "react-router";
import { toast } from "sonner";

import { useRetry } from "#src/api/hooks.ts";
import { errorMessage } from "#src/api/client.ts";
import { DeleteDocumentDialog } from "#src/components/DeleteDocumentDialog.tsx";
import { PendingButton } from "#src/components/PendingButton.tsx";
import { scrollBelowHeader } from "#src/components/PageHeader.tsx";
import { ProgressText } from "#src/components/ProgressText.tsx";
import { StateStripe } from "#src/components/StateStripe.tsx";
import { StatusBadge } from "#src/components/StatusBadge.tsx";
import { Card } from "#src/components/ui/card.tsx";
import { typeLabel } from "#src/lib/format.ts";
import { documentTone } from "#src/lib/status.ts";

import { UploadVersionDialog } from "./UploadDialogs.tsx";

type DocumentSummary = DocumentList["documents"][number];

/**
 * One document: a stretched-link row (the title link covers the whole card) with a state stripe,
 * the state as text, and actions that sit above the link so they never navigate.
 */
export function DocumentRow({ document }: { document: DocumentSummary }) {
  const { latestVersion: version, progress } = document;
  const retry = useRetry(document.id);
  const tone = documentTone(version.status, progress);

  return (
    <motion.li
      layout="position"
      exit={{ opacity: 0, transition: { duration: 0.2, ease: "easeOut" } }}
      className={scrollBelowHeader}
    >
      {/* Hover and focus styles belong to the row, so they hold while a control inside it is hovered. */}
      <Card className="group relative gap-3 overflow-hidden transition-colors hover:bg-accent/40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        <StateStripe tone={tone} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4">
          <div className="min-w-0 flex-1">
            <Link
              to={`/documents/${encodeURIComponent(document.id)}`}
              className="font-semibold underline-offset-4 outline-none after:absolute after:inset-0 group-hover:underline group-has-[:focus-visible]:underline"
            >
              {document.title}
            </Link>
            <p className="text-sm text-muted-foreground">
              {typeLabel(document.type)} · v{version.version}
            </p>
          </div>
          {/* Extracted rows say what needs attention; the others say where extraction stands. */}
          {version.status === "extracted" ? (
            <ProgressText progress={progress} compact />
          ) : (
            <StatusBadge status={version.status} attempts={version.attempts} />
          )}
          <div data-slot="row-actions" className="relative z-10 flex flex-wrap gap-2">
            {version.status === "failed" && (
              <PendingButton
                size="sm"
                pending={retry.isPending}
                onClick={() =>
                  retry.mutate(undefined, { onSuccess: () => toast.success(`Retry queued for ${document.title}`) })
                }
              >
                Retry
              </PendingButton>
            )}
            <UploadVersionDialog documentId={document.id} title={document.title} nextVersion={version.version + 1} />
            <DeleteDocumentDialog documentId={document.id} title={document.title} />
          </div>
        </div>
        {version.status === "failed" && (
          <p role="alert" className="px-4 text-sm text-error-text">
            {version.lastError ?? "Extraction failed."}
          </p>
        )}
        {retry.error && (
          <p role="alert" className="relative z-10 px-4 text-sm text-error-text">
            {errorMessage(retry.error)}
          </p>
        )}
      </Card>
    </motion.li>
  );
}
