import { RotateCw } from "lucide-react";

import { Button } from "#src/components/ui/button.tsx";

/** The error state of a data view: what happened and a Retry action. */
export function ErrorPanel({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-error-line bg-error-soft p-4">
      <div>
        <p className="font-semibold text-error-text">{title}</p>
        <p className="text-sm text-error-text">{message}</p>
      </div>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RotateCw />
        Retry
      </Button>
    </div>
  );
}
