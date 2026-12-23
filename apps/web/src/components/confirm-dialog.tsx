import {
  useState,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

type ConfirmDialogProps = {
  trigger: ReactElement;
  /** A short question, e.g. "Delete Milo?". */
  title: string;
  /** What will happen, in words that match the real rules. */
  description: ReactNode;
  confirmLabel: string;
  /** Shown on the confirm button while the action runs. */
  pendingLabel?: string;
  cancelLabel?: string;
  /** Red confirm button for destructive or final actions (the default). */
  destructive?: boolean;
  /**
   * Runs the action. The dialog stays open, with both buttons disabled, until
   * it settles, then closes. Errors are shown by the global mutation toast
   * (query-client.ts), so a rejection only closes the dialog.
   */
  onConfirm: () => Promise<unknown>;
  /**
   * `false`: a rejected `onConfirm` keeps the dialog open, for dialogs whose
   * fields hold typed text and that show the error themselves (in
   * `children`), so the user can retry without losing it.
   */
  closeOnError?: boolean;
  /**
   * Checks the extra fields first: returning `false` keeps the dialog open
   * without running the action (the fields show their own errors).
   */
  beforeConfirm?: () => boolean;
  /** Extra fields between the description and the buttons (e.g. a reason). */
  children?: ReactNode;
  /** Called after the dialog closes, e.g. to reset a reason field. */
  onClose?: () => void;
  /**
   * Where focus goes when the dialog closes, for actions that remove their
   * own trigger (focus would otherwise fall back to the page body). `null`
   * keeps the default: back to the trigger.
   */
  focusAfterClose?: () => HTMLElement | null;
};

/**
 * The one confirmation pattern for destructive or final actions (delete a
 * pet, accept/reject an application, admin moderation). Focus starts on
 * Cancel, the safe choice.
 */
const ConfirmDialog = ({
  trigger,
  title,
  description,
  confirmLabel,
  pendingLabel,
  cancelLabel,
  destructive = true,
  onConfirm,
  closeOnError = true,
  beforeConfirm,
  children,
  onClose,
  focusAfterClose,
}: ConfirmDialogProps) => {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const [isPending, setIsPending] = useState(false);

  const close = () => {
    setOpen(false);
    onClose?.();
  };

  const handleOpenChange = (next: boolean) => {
    // Esc and Cancel can't close the dialog while the action runs.
    if (isPending) {
      return;
    }

    if (next) {
      setOpen(true);
    } else {
      close();
    }
  };

  const handleConfirm = async (event: MouseEvent) => {
    // Keep the dialog open until the action has finished.
    event.preventDefault();

    if (beforeConfirm && !beforeConfirm()) {
      return;
    }

    setIsPending(true);
    let failed = false;

    try {
      await onConfirm();
    } catch {
      // Reported by the global error toast, or by the dialog's own fields.
      failed = true;
    } finally {
      setIsPending(false);

      if (!failed || closeOnError) {
        close();
      }
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          const target = focusAfterClose?.();

          if (target) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>

        {children}

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <AlertDialogCancel asChild>
            <Button variant="outline" disabled={isPending}>
              {cancelLabel ?? t('actions.cancel')}
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant={destructive ? 'destructive' : 'default'}
              disabled={isPending}
              aria-busy={isPending}
              onClick={(event) => void handleConfirm(event)}
            >
              {isPending && pendingLabel ? pendingLabel : confirmLabel}
            </Button>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export { ConfirmDialog };
