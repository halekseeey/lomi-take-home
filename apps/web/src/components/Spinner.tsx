import { Loader2 } from "lucide-react";

import { cn } from "#src/lib/utils.ts";

export function Spinner({ className }: { className?: string }) {
  return <Loader2 data-slot="spinner" aria-hidden="true" className={cn("size-4 motion-safe:animate-spin", className)} />;
}
