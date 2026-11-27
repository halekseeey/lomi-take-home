import { stripeClass, type StatusTone } from "#src/lib/status.ts";
import { cn } from "#src/lib/utils.ts";

/**
 * The thin stripe on the left edge of a row or card. It is an inner element, so it follows the
 * rounded corners; the parent must be `relative overflow-hidden`. The state is always also text.
 */
export function StateStripe({ tone }: { tone: StatusTone }) {
  return (
    <span
      aria-hidden="true"
      data-slot="state-stripe"
      data-tone={tone}
      className={cn("absolute inset-y-0 left-0 w-1", stripeClass[tone])}
    />
  );
}
