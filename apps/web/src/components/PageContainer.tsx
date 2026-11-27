import type * as React from "react";

import { cn } from "#src/lib/utils.ts";

/**
 * The one page width of the app: full width with the same padding on small and medium screens,
 * one max width centred on large screens. Pages never set their own width.
 */
export function PageContainer({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="page-container"
      className={cn("w-full px-4 lg:mx-auto lg:max-w-5xl", className)}
      {...props}
    />
  );
}
