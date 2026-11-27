import { documentTypeSchema, type DocumentType } from "@lomi/core";
import { Upload } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { errorMessage } from "#src/api/client.ts";
import { useUploadDocument, useUploadVersion } from "#src/api/hooks.ts";
import { FilePicker } from "#src/components/FilePicker.tsx";
import { PendingButton } from "#src/components/PendingButton.tsx";
import { Button } from "#src/components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#src/components/ui/dialog.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#src/components/ui/select.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "#src/components/ui/tooltip.tsx";
import { typeLabel } from "#src/lib/format.ts";

/** The header's two upload buttons share one fixed width (200 px), so they look the same on both pages. */
export const UPLOAD_BUTTON_WIDTH = "w-50";

/** Opens the "Upload document" dialog: a type and a PDF create a new document at v1. */
export function UploadDocumentDialog() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className={UPLOAD_BUTTON_WIDTH}>
          <Upload />
          Upload document
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload document</DialogTitle>
          <DialogDescription>Pick the document type and a PDF. Extraction starts right away.</DialogDescription>
        </DialogHeader>
        <NewDocumentForm onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

interface UploadVersionDialogProps {
  documentId: string;
  title: string;
  /** The number the new version will get. */
  nextVersion: number;
  /** Look of the trigger: small and outline in a list row, the same as "Upload document" in the header. */
  variant?: "default" | "outline";
  size?: "default" | "sm";
  className?: string;
}

/** Opens the "Upload new version" dialog for one document. */
export function UploadVersionDialog({ documentId, title, nextVersion, variant = "outline", size = "sm", className }: UploadVersionDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant} size={size} className={className}>
          <Upload />
          Upload new version
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload new version</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-col gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <p className="truncate font-medium text-foreground">{title}</p>
                </TooltipTrigger>
                <TooltipContent>{title}</TooltipContent>
              </Tooltip>
              <p className="text-muted-foreground">This will become v{nextVersion}</p>
              <p className="pt-1 text-muted-foreground">Values that didn&apos;t change keep their review. Changed values come back for review.</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <NewVersionForm documentId={documentId} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function FormFooter({ pending, error, submitLabel, ready }: { pending: boolean; error: string | null; submitLabel: string; ready: boolean }) {
  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-error-text">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="ghost" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <PendingButton type="submit" pending={pending} disabled={!ready}>
          {submitLabel}
        </PendingButton>
      </DialogFooter>
    </>
  );
}

function NewDocumentForm({ onDone }: { onDone: () => void }) {
  const typeId = useId();
  const [type, setType] = useState<DocumentType | "">("");
  const [file, setFile] = useState<File | null>(null);
  const upload = useUploadDocument();

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (upload.isPending) return;
    if (!type || !file) return;
    upload.mutate(
      { type, file },
      {
        onSuccess: (accepted) => {
          toast.success(`Uploaded ${file.name}. Extraction is queued.`, { description: `Document ${accepted.documentId}` });
          onDone();
        },
      },
    );
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={typeId} className="text-sm font-medium">
          Document type
        </label>
        <Select value={type} onValueChange={(next) => setType(documentTypeSchema.parse(next))} disabled={upload.isPending}>
          <SelectTrigger id={typeId} className="w-full">
            <SelectValue placeholder="Choose a type" />
          </SelectTrigger>
          <SelectContent>
            {documentTypeSchema.options.map((option) => (
              <SelectItem key={option} value={option}>
                {typeLabel(option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <FilePicker file={file} onChange={setFile} disabled={upload.isPending} />
      <FormFooter
        pending={upload.isPending}
        error={upload.error ? errorMessage(upload.error) : null}
        submitLabel="Upload"
        ready={type !== "" && file !== null}
      />
    </form>
  );
}

function NewVersionForm({ documentId, onDone }: { documentId: string; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const upload = useUploadVersion(documentId);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (upload.isPending) return;
    if (!file) return;
    upload.mutate(file, {
      onSuccess: (accepted) => {
        toast.success(`Uploaded v${accepted.version}. Extraction is queued.`);
        onDone();
      },
    });
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <FilePicker file={file} onChange={setFile} disabled={upload.isPending} />
      <FormFooter
        pending={upload.isPending}
        error={upload.error ? errorMessage(upload.error) : null}
        submitLabel="Upload"
        ready={file !== null}
      />
    </form>
  );
}
