import type { ReactNode } from "react";
import { Link } from "react-router";

import { headerTitle } from "#src/components/PageHeader.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "#src/components/ui/tooltip.tsx";
import { cn } from "#src/lib/utils.ts";

export interface Crumb {
  label: ReactNode;
  /** Where the crumb links to; the last crumb is the current page and never links. */
  to?: string;
  /** The full text, shown in a tooltip when the label is truncated with an ellipsis. */
  fullLabel?: string;
}

/**
 * The page's title as a breadcrumb: "Documents / Invoice 001". The last item is the current page
 * (aria-current="page") and is the page's h1; a long one truncates and shows its full text in a tooltip.
 */
export function Breadcrumb({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-2">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          const heading = <h1 className={cn("truncate", headerTitle)}>{item.label}</h1>;
          return (
            <li
              key={index}
              aria-current={last ? "page" : undefined}
              className={cn("flex items-center gap-2", last ? "min-w-0" : "shrink-0")}
            >
              {last ? (
                item.fullLabel ? (
                  <Tooltip>
                    <TooltipTrigger asChild>{heading}</TooltipTrigger>
                    <TooltipContent>{item.fullLabel}</TooltipContent>
                  </Tooltip>
                ) : (
                  heading
                )
              ) : (
                <>
                  <Link
                    to={item.to ?? "/"}
                    className={cn(headerTitle, "rounded-sm text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring")}
                  >
                    {item.label}
                  </Link>
                  <span aria-hidden="true" className={cn(headerTitle, "font-normal text-muted-foreground")}>
                    /
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
