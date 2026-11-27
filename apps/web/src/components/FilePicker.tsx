import { FileText, Upload } from "lucide-react";
import { useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";

import { Button } from "#src/components/ui/button.tsx";
import { cn } from "#src/lib/utils.ts";

/** Largest PDF the API accepts. */
export const MAX_PDF_BYTES = 10 * 1024 * 1024;

/** "340 KB" or "1.2 MB". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function validate(file: File): string | null {
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (!isPdf) return "That file is not a PDF. Choose a PDF file.";
  if (file.size > MAX_PDF_BYTES) return `That file is ${formatFileSize(file.size)}. The limit is 10 MB.`;
  return null;
}

interface FilePickerProps {
  file: File | null;
  /** Called with the chosen PDF, or null when the choice was rejected. */
  onChange: (file: File | null) => void;
  disabled?: boolean;
}

/**
 * The one PDF picker of every upload dialog: a dashed drop zone with a visually hidden native
 * input behind it. The zone is focusable and opens the picker with Enter or Space; dropping a
 * file on it works too. After a pick it shows the file's name and size with a Change button.
 */
export function FilePicker({ file, onChange, disabled = false }: FilePickerProps) {
  const inputId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function accept(next: File | undefined) {
    if (!next) return;
    const problem = validate(next);
    setError(problem);
    onChange(problem ? null : next);
  }

  function openPicker() {
    if (!disabled) inputRef.current?.click();
  }

  const dropProps = {
    onDragOver: (event: DragEvent) => {
      if (disabled) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragEnter: (event: DragEvent) => {
      if (disabled) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event: DragEvent) => {
      // Moving onto a child of the zone also fires dragleave; only leaving the zone counts.
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setDragging(false);
      if (!disabled) accept(event.dataTransfer.files[0]);
    },
  };

  const boxClass = cn(
    "flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors",
    dragging ? "border-ring bg-accent" : "border-input",
    disabled && "opacity-50",
  );

  return (
    <div className="flex flex-col gap-2">
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="application/pdf"
        aria-label="PDF file"
        aria-describedby={error ? errorId : undefined}
        tabIndex={-1}
        disabled={disabled}
        className="sr-only"
        onChange={(event) => {
          accept(event.target.files?.[0]);
          // Clearing the value lets the same file be chosen again after an error.
          event.target.value = "";
        }}
      />
      {file ? (
        <div data-slot="file-picker-box" className={boxClass} {...dropProps}>
          <FileText aria-hidden="true" className="size-6 text-muted-foreground" />
          <p className="max-w-full truncate text-sm font-medium">{file.name}</p>
          <p className="text-xs text-muted-foreground">{formatFileSize(file.size)}</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" disabled={disabled} onClick={openPicker}>
            Change
          </Button>
        </div>
      ) : (
        <label
          htmlFor={inputId}
          data-slot="file-picker-box"
          tabIndex={disabled ? -1 : 0}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              openPicker();
            }
          }}
          className={cn(boxClass, "outline-none focus-visible:ring-2 focus-visible:ring-ring")}
          {...dropProps}
        >
          <Upload aria-hidden="true" className="size-6 text-muted-foreground" />
          <span className="text-sm font-medium">Choose a PDF or drop it here</span>
          <span className="text-xs text-muted-foreground">PDF up to 10 MB</span>
        </label>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-sm text-error-text">
          {error}
        </p>
      )}
    </div>
  );
}
