import type * as React from "react";

import { Button } from "#src/components/ui/button.tsx";
import { Spinner } from "#src/components/Spinner.tsx";
import { cn } from "#src/lib/utils.ts";

type PendingButtonProps = React.ComponentProps<typeof Button> & { pending?: boolean };

/**
 * A button that shows a spinner while its action runs. It keeps its width (the label stays in
 * layout, only hidden), keeps focus, and ignores clicks until the action is done.
 */
export function PendingButton({ pending = false, onClick, children, ...props }: PendingButtonProps) {
  return (
    <Button
      {...props}
      aria-busy={pending}
      aria-disabled={pending || undefined}
      onClick={(event) => {
        if (pending) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      <span className={cn("inline-flex items-center gap-2", pending && "opacity-0")}>{children}</span>
      {pending && <Spinner className="absolute" />}
    </Button>
  );
}
