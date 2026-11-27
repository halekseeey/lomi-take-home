import type { VersionSummary } from "@lomi/core";
import { Info, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";

import { errorMessage } from "#src/api/client.ts";
import { useDocumentDetail, useRetry, useVersions } from "#src/api/hooks.ts";
import { isBusy } from "#src/api/polling.ts";
import { ErrorPanel } from "#src/components/ErrorPanel.tsx";
import { PendingButton } from "#src/components/PendingButton.tsx";
import { PageBody, pageHeaderBottom } from "#src/components/PageHeader.tsx";
import { Button } from "#src/components/ui/button.tsx";
import { Skeleton } from "#src/components/ui/skeleton.tsx";
import { valueDomId } from "#src/components/ValueCard.tsx";
import { groupValues, progressFromValues, type JumpKind } from "#src/lib/format.ts";

import { DocumentHeader, DocumentHeaderPlaceholder, PROGRESS_COUNTS_ID } from "./DocumentHeader.tsx";
import { ReviewColumn } from "./ReviewColumn.tsx";

function PageSkeleton() {
  return (
    <>
      <DocumentHeaderPlaceholder />
      <PageBody>
        <div aria-hidden="true" className="flex flex-col gap-3">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-36 rounded-xl" />
          ))}
        </div>
      </PageBody>
    </>
  );
}

function Banner({ tone, children }: { tone: "info" | "error"; children: ReactNode }) {
  const Icon = tone === "info" ? Info : TriangleAlert;
  return (
    <div
      role={tone === "info" ? "status" : "alert"}
      className={
        tone === "info"
          ? "flex flex-wrap items-center gap-2 rounded-xl border bg-muted p-3 text-sm"
          : "flex flex-wrap items-center gap-2 rounded-xl border border-error-line bg-error-soft p-3 text-sm text-error-text"
      }
    >
      <Icon className="size-4 shrink-0" />
      {children}
    </div>
  );
}

function RetryButton({ documentId }: { documentId: string }) {
  const retry = useRetry(documentId);
  return (
    <>
      <PendingButton
        size="sm"
        variant="outline"
        pending={retry.isPending}
        onClick={() => retry.mutate(undefined, { onSuccess: () => toast.success("Retry queued") })}
      >
        Retry
      </PendingButton>
      {retry.error && <span role="alert">{errorMessage(retry.error)}</span>}
    </>
  );
}

/** How long the landing ring stays on a card after a jump, before it fades out. */
const HIGHLIGHT_MS = 1500;

export function DocumentPage() {
  const { id = "" } = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const versionsQuery = useVersions(id);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const highlightTimer = useRef<number | undefined>(undefined);
  // The card the last jump landed on. Near the end of the page a card cannot reach the top, so
  // position alone would pick it again on the next click.
  const lastTarget = useRef<HTMLElement | null>(null);
  useEffect(() => () => window.clearTimeout(highlightTimer.current), []);

  const versions = versionsQuery.data?.versions ?? [];
  const latest = versions.reduce<VersionSummary | undefined>((best, v) => (!best || v.version > best.version ? v : best), undefined);
  const latestExtracted = versions
    .filter((v) => v.status === "extracted")
    .reduce<VersionSummary | undefined>((best, v) => (!best || v.version > best.version ? v : best), undefined);

  const requested = Number(search.get("v"));
  const requestedExists = versions.some((v) => v.version === requested);
  const selectedNumber = requestedExists ? requested : (latestExtracted ?? latest)?.version;
  const detailQuery = useDocumentDetail(id, selectedNumber);

  if (versionsQuery.isError) {
    return (
      <>
        <DocumentHeaderPlaceholder title="Document" />
        <PageBody>
          <ErrorPanel
            title="Could not load this document"
            message={`${errorMessage(versionsQuery.error)} Go back to the list or retry.`}
            onRetry={() => void versionsQuery.refetch()}
          />
        </PageBody>
      </>
    );
  }
  if (versionsQuery.isPending || !latest || (detailQuery.isPending && !detailQuery.isError)) return <PageSkeleton />;
  if (detailQuery.isError) {
    return (
      <>
        <DocumentHeaderPlaceholder title="Document" />
        <PageBody>
          <ErrorPanel
            title="Could not load this version"
            message={errorMessage(detailQuery.error)}
            onRetry={() => void detailQuery.refetch()}
          />
        </PageBody>
      </>
    );
  }

  const detail = detailQuery.data;
  const shown = detail.version;
  const isExtracted = shown.status === "extracted";
  const isReviewable = isExtracted && latestExtracted?.version === shown.version;
  const olderThan = latestExtracted && shown.version < latestExtracted.version ? latestExtracted.version : null;

  // The earliest newer version still in flight is the one the reviewer waits for.
  const newerBusy = versions.filter((v) => v.version > shown.version && isBusy(v.status)).sort((a, b) => a.version - b.version)[0];
  const newerFailed = versions.find((v) => v.version > shown.version && v.status === "failed");
  const verb = isReviewable ? "reviewing" : "viewing";

  function selectVersion(value: string) {
    const next = new URLSearchParams(search);
    // The latest extracted version is the default, so it needs no URL parameter and keeps following new uploads.
    if (Number(value) === latestExtracted?.version) next.delete("v");
    else next.set("v", value);
    setSearch(next);
  }

  function jump(kind: JumpKind) {
    const groups = groupValues(detail.values);
    const targets = (kind === "pending" ? groups.needsReview : groups.gaps)
      .map((value) => ({ id: value.id, element: document.getElementById(valueDomId(value.id)) }))
      .filter((target): target is { id: string; element: HTMLElement } => target.element !== null);
    const first = targets[0];
    if (!first) return;

    // A card scrolled to sits right under the header, so "below" means below the header's bottom edge.
    const headerBottom = pageHeaderBottom();
    const next =
      targets.find(({ element }) => {
        const top = element.getBoundingClientRect().top;
        if (top <= headerBottom + 1) return false;
        return !(element === lastTarget.current && top < window.innerHeight);
      }) ?? first;

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    next.element.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    next.element.focus({ preventScroll: true });
    lastTarget.current = next.element;
    setHighlightedId(next.id);
    window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlightedId(null), HIGHLIGHT_MS);
  }

  // After a review, focus goes to the next card that still needs attention (gaps come first), or to
  // the header counts when none is left. Reviewing a finished card keeps focus on that card.
  function handleReviewed(valueId: string) {
    const { gaps, needsReview } = groupValues(detail.values);
    const attention = [...gaps, ...needsReview];
    const index = attention.findIndex((value) => value.id === valueId);
    if (index === -1) {
      document.getElementById(valueDomId(valueId))?.focus();
      return;
    }
    const next = attention[index + 1] ?? attention.find((value) => value.id !== valueId);
    const target = next ? document.getElementById(valueDomId(next.id)) : document.getElementById(PROGRESS_COUNTS_ID);
    target?.focus();
  }

  return (
    <>
      <DocumentHeader
        documentId={id}
        title={detail.title}
        versions={versions}
        shown={shown}
        progress={isExtracted ? progressFromValues(detail.values) : null}
        onSelectVersion={selectVersion}
        onJump={jump}
        onDeleted={() => void navigate("/")}
      />

      <PageBody>
        {newerBusy && (
          <Banner tone="info">
            <span>
              v{newerBusy.version} is {newerBusy.status === "extracting" ? "being extracted" : "queued for extraction"}; you are {verb} v
              {shown.version}.
            </span>
          </Banner>
        )}
        {newerFailed && (
          <Banner tone="error">
            <span>
              v{newerFailed.version} failed to extract{newerFailed.lastError ? `: ${newerFailed.lastError}` : "."} You are {verb} v
              {shown.version}.
            </span>
            {newerFailed.version === latest.version && <RetryButton documentId={id} />}
          </Banner>
        )}
        {olderThan !== null && (
          <Banner tone="info">
            <span>
              v{shown.version} is read-only: only v{olderThan}, the latest extracted version, can be reviewed.
            </span>
            <Button variant="link" size="sm" className="h-auto p-0" onClick={() => selectVersion(String(olderThan))}>
              Go to v{olderThan}
            </Button>
          </Banner>
        )}
        {!isExtracted && <VersionPending version={shown} isLatest={shown.version === latest.version} documentId={id} />}
        {isExtracted && (
          <ReviewColumn detail={detail} readOnly={!isReviewable} highlightedId={highlightedId} onReviewed={handleReviewed} />
        )}
      </PageBody>
    </>
  );
}

function VersionPending({ version, isLatest, documentId }: { version: VersionSummary; isLatest: boolean; documentId: string }) {
  if (version.status === "failed") {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-error-line bg-error-soft p-4 text-error-text">
        <div>
          <p className="font-semibold">Extraction failed</p>
          <p className="text-sm">{version.lastError ?? "No error was recorded."}</p>
        </div>
        {isLatest && <RetryButton documentId={documentId} />}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="text-sm text-muted-foreground">
        {version.status === "queued"
          ? "Waiting in the queue. Values appear here when extraction finishes."
          : "Extracting values. They appear here when extraction finishes."}
      </p>
      {[0, 1, 2].map((key) => (
        <Skeleton key={key} aria-hidden="true" className="h-28 rounded-xl" />
      ))}
    </div>
  );
}
