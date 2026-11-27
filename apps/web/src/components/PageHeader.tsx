import { useEffect, useRef, useState, type ReactNode } from "react";

import { PageContainer } from "#src/components/PageContainer.tsx";
import { cn } from "#src/lib/utils.ts";

/** The one title style of both headers: "Documents" and the document title after the slash. */
export const headerTitle = "text-lg leading-7 font-semibold";

const HEADER_SELECTOR = '[data-slot="page-header"]';

/** scroll-margin-top for rows and cards: the header height, so a card scrolled to sits right under it. */
export const scrollBelowHeader = "scroll-mt-[var(--sticky-header-height,0px)]";

/** Bottom edge of the page header in viewport pixels, or 0 when the page has none. */
export function pageHeaderBottom(): number {
  return document.querySelector(HEADER_SELECTOR)?.getBoundingClientRect().bottom ?? 0;
}

interface PageHeaderProps {
  breadcrumb: ReactNode;
  actions?: ReactNode;
  summary?: ReactNode;
}

/**
 * The sticky header both pages share: a full-width bar attached to the top of the viewport, with
 * its content aligned to the page container. It must be a direct child of the layout's `main`,
 * which is where it sticks and where its sentinel and height variable live. The shadow appears
 * once the sentinel at the top of `main` leaves the viewport, meaning content now scrolls under it.
 *
 * Both pages use the same two columns. The left one has two rows of fixed height (the breadcrumb,
 * then a one-line summary); the right one holds the actions, vertically centred across both rows.
 */
export function PageHeader({ breadcrumb, actions, summary }: PageHeaderProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setScrolled(!entry.isIntersecting);
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  // Rows and cards use the header height plus its offset as scroll-margin-top. CSS cannot read an
  // element's height, so it is published as a variable on the container.
  useEffect(() => {
    const header = headerRef.current;
    const container = header?.parentElement; // the layout's main
    if (!header || !container) return;
    const publish = () => container.style.setProperty("--sticky-header-height", `${header.getBoundingClientRect().height}px`);
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(header);
    return () => {
      observer?.disconnect();
      container.style.removeProperty("--sticky-header-height");
    };
  }, []);

  return (
    <>
      <div
        ref={sentinelRef}
        aria-hidden="true"
        data-slot="page-header-sentinel"
        className="pointer-events-none absolute top-0 left-0 h-px w-px"
      />
      <header
        ref={headerRef}
        data-slot="page-header"
        data-scrolled={scrolled}
        className={cn(
          "sticky top-0 z-20 w-full border-b bg-background/80 backdrop-blur-md",
          "motion-safe:transition-shadow motion-safe:duration-200 motion-safe:ease-out",
          scrolled ? "shadow-lg shadow-black/10 dark:shadow-black/40" : "shadow-none",
        )}
      >
        <PageContainer className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
          {/* Left column: two rows of fixed height. */}
          <div data-slot="page-header-main" className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
            <div data-slot="page-header-top" className="flex h-9 items-center">
              {breadcrumb}
            </div>
            <div
              data-slot="page-header-summary"
              className="-mx-1 flex h-7 items-center gap-x-3 overflow-x-auto px-1 text-sm whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {summary}
            </div>
          </div>
          {/* Right column: the actions, centred across both rows; they wrap under the left column when narrow. */}
          {actions && (
            <div data-slot="page-header-actions" className="flex shrink-0 items-center gap-2">
              {actions}
            </div>
          )}
        </PageContainer>
      </header>
    </>
  );
}

/** The page content below the header, in the same container so both line up. */
export function PageBody({ children }: { children: ReactNode }) {
  return <PageContainer className="flex flex-col gap-4 py-4">{children}</PageContainer>;
}
