import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

import { cn } from "#src/lib/utils.ts";

// The colour variants carry meaning: attention = needs review, done = reviewed, error = gap or
// failure.
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap [&_svg]:size-3",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        outline: "bg-card text-foreground",
        muted: "border-transparent bg-muted text-muted-foreground",
        attention: "border-attention-line bg-attention-soft text-attention-text",
        done: "border-done-line bg-done-soft text-done-text",
        error: "border-error-line bg-error-soft text-error-text",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Badge({ className, variant, ...props }: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
