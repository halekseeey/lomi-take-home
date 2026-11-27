import { AnimatePresence } from "motion/react";
import { useMemo } from "react";

import { errorMessage } from "#src/api/client.ts";
import { useDocuments } from "#src/api/hooks.ts";
import { Breadcrumb } from "#src/components/Breadcrumb.tsx";
import { ErrorPanel } from "#src/components/ErrorPanel.tsx";
import { PageBody, PageHeader } from "#src/components/PageHeader.tsx";
import { Skeleton } from "#src/components/ui/skeleton.tsx";
import { attentionRank } from "#src/lib/format.ts";

import { DocumentRow } from "./DocumentRow.tsx";
import { UploadDocumentDialog } from "./UploadDialogs.tsx";

function ListSkeleton() {
  return (
    <ul aria-hidden="true" className="flex flex-col gap-3">
      {[0, 1, 2].map((key) => (
        <li key={key} className="flex items-center gap-4 rounded-xl border bg-card p-4">
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-28" />
          </div>
          <Skeleton className="h-5 w-24 rounded-full" />
          <Skeleton className="h-4 w-44" />
          <Skeleton className="h-8 w-36" />
        </li>
      ))}
    </ul>
  );
}

export function DocumentsPage() {
  const query = useDocuments();

  const rows = useMemo(() => {
    const documents = query.data?.documents ?? [];
    return [...documents].sort(
      (a, b) =>
        attentionRank(a.latestVersion.status, a.progress) - attentionRank(b.latestVersion.status, b.progress) ||
        a.title.localeCompare(b.title),
    );
  }, [query.data]);

  const needAttention = rows.filter((row) => attentionRank(row.latestVersion.status, row.progress) <= 1).length;

  return (
    <>
      <PageHeader
        breadcrumb={<Breadcrumb items={[{ label: "Documents" }]} />}
        actions={rows.length > 0 ? <UploadDocumentDialog /> : null}
        summary={
          <p role="status" className="text-muted-foreground">
            {query.data && rows.length > 0
              ? needAttention > 0
                ? `${needAttention} of ${rows.length} ${needAttention === 1 ? "document needs" : "documents need"} attention`
                : "Nothing needs attention"
              : " "}
          </p>
        }
      />

      <PageBody>
      {query.isPending ? (
        <ListSkeleton />
      ) : query.isError ? (
        <ErrorPanel
          title="Could not load documents"
          message={`${errorMessage(query.error)} Check that the API is running, then retry.`}
          onRetry={() => void query.refetch()}
        />
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed bg-card p-4">
          <h2 className="text-lg font-semibold">No documents yet</h2>
          <p className="text-sm text-muted-foreground">Upload a PDF to extract its values and review them here.</p>
          <UploadDocumentDialog />
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {/* Rows slide to their new place; a deleted row fades out first. */}
          <AnimatePresence initial={false}>
            {rows.map((row) => (
              <DocumentRow key={row.id} document={row} />
            ))}
          </AnimatePresence>
        </ul>
      )}
      </PageBody>
    </>
  );
}
