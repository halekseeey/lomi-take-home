import { useEffect, useMemo, useRef } from "react";

import { errorMessage } from "#src/api/client.ts";
import { useVersionText } from "#src/api/hooks.ts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#src/components/ui/dialog.tsx";
import { Skeleton } from "#src/components/ui/skeleton.tsx";
import { findQuote } from "#src/lib/highlight.ts";

interface QuoteDialogProps {
  documentId: string;
  version: number;
  field: string;
  /** The value shown in the dialog header. */
  value: string | null;
  quote: string;
}

/**
 * The whole quote block is one button: the quote in monospace with the label "Show in document" on its right.
 * It opens the version's parsed text with the quote marked; Radix handles focus (back to this
 * button on close) and Esc.
 */
export function QuoteDialog({ documentId, version, field, value, quote }: QuoteDialogProps) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="group flex w-full items-center gap-3 rounded-md bg-muted py-1 pr-3 pl-3 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          {/* First in the DOM so the accessible name reads "Show in document: <quote>", shown on the right. */}
          <span className="order-2 shrink-0 text-xs font-medium text-muted-foreground transition-colors group-hover:text-primary group-focus-visible:text-primary">
            Show in document<span className="sr-only">:</span>
          </span>{" "}
          <span className="order-1 min-w-0 flex-1 py-1 font-mono text-xs break-words whitespace-pre-wrap text-muted-foreground">
            {quote}
          </span>
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <QuoteDialogBody documentId={documentId} version={version} field={field} value={value} quote={quote} />
      </DialogContent>
    </Dialog>
  );
}

// Mounted only while the dialog is open, so the text is fetched on first open and cached after that.
function QuoteDialogBody({ documentId, version, field, value, quote }: QuoteDialogProps) {
  const query = useVersionText(documentId, version);
  const text = query.data?.text ?? null;
  const range = useMemo(() => (text === null ? null : findQuote(text, quote)), [text, quote]);

  let description: string;
  if (query.isPending) description = "Loading the document text.";
  else if (query.isError) description = `Could not load the document text. ${errorMessage(query.error)}`;
  else if (text === null) description = `The text of v${version} is not available yet because the version has not been parsed.`;
  else if (!range) description = `The quote could not be found in the text of v${version}.`;
  else description = `The quoted evidence is highlighted in the document text below and scrolled into view.`;

  return (
    <>
      <DialogHeader>
        <DialogTitle className="pr-6 break-words">
          {field} · {value ?? "no value"} · v{version}
        </DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {query.isPending ? (
        <div aria-hidden="true" className="flex flex-col gap-2">
          {["w-3/4", "w-full", "w-5/6", "w-2/3", "w-full", "w-4/5"].map((width, index) => (
            <Skeleton key={index} className={`h-3 ${width}`} />
          ))}
        </div>
      ) : text !== null ? (
        <SourceText text={text} range={range} />
      ) : null}
    </>
  );
}

function SourceText({ text, range }: { text: string; range: ReturnType<typeof findQuote> }) {
  const markRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    markRef.current?.scrollIntoView?.({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  }, [range]);

  return (
    <pre
      tabIndex={0}
      className="max-h-[60vh] overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {range ? (
        <>
          {text.slice(0, range.start)}
          <mark
            ref={markRef}
            aria-label="quoted evidence"
            className="rounded-sm bg-attention-line text-foreground motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in"
          >
            {text.slice(range.start, range.end)}
          </mark>
          {text.slice(range.end)}
        </>
      ) : (
        text
      )}
    </pre>
  );
}
