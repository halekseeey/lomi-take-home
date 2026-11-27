import { Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { errorMessage } from "#src/api/client.ts";
import { useDeleteDocument } from "#src/api/hooks.ts";
import { PendingButton } from "#src/components/PendingButton.tsx";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "#src/components/ui/alert-dialog.tsx";
import { Button } from "#src/components/ui/button.tsx";

interface DeleteDocumentDialogProps {
  documentId: string;
  title: string;
  /** Look of the trigger: a quiet button in a list row, a secondary one in the page header. */
  variant?: "ghost" | "outline";
  size?: "sm" | "default";
  /** Called after the document is gone, for example to leave the document page. */
  onDeleted?: () => void;
}

/** A Delete button that asks for confirmation. */
export function DeleteDocumentDialog({ variant = "ghost", size = "sm", ...props }: DeleteDocumentDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <DeleteDocumentAlert {...props} open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button variant={variant} size={size} aria-label={`Delete ${props.title}`}>
          <Trash2 />
          Delete
        </Button>
      </AlertDialogTrigger>
    </DeleteDocumentAlert>
  );
}

/**
 * The confirmation itself, controlled so a menu item can open it. A refusal (for example 409
 * while extracting) is shown inline in the dialog.
 */
export function DeleteDocumentAlert({
  documentId,
  title,
  onDeleted,
  open,
  onOpenChange,
  children,
}: DeleteDocumentDialogProps & { open: boolean; onOpenChange: (open: boolean) => void; children?: ReactNode }) {
  const remove = useDeleteDocument(documentId);

  function confirm() {
    if (remove.isPending) return;
    remove.mutate(undefined, {
      onSuccess: () => {
        onOpenChange(false);
        toast.success(`Deleted ${title}`);
        onDeleted?.();
      },
    });
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // The dialog stays until the request is done, so the outcome is always seen.
        if (remove.isPending) return;
        if (next) remove.reset();
        onOpenChange(next);
      }}
    >
      {children}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {title}?</AlertDialogTitle>
          <AlertDialogDescription>
            This deletes {title} with all its versions, extracted values and reviews. This cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.error && (
          <p role="alert" className="text-sm text-error-text">
            {errorMessage(remove.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
          {/* Not AlertDialogAction: that closes the dialog on click, before the request is done. */}
          <PendingButton variant="destructive" pending={remove.isPending} onClick={confirm}>
            Delete document
          </PendingButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
