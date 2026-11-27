import type * as React from "react";

import { cn } from "#src/lib/utils.ts";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="skeleton" className={cn("rounded-md bg-muted motion-safe:animate-pulse", className)} {...props} />;
}

export { Skeleton };
