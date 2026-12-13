/**
 * AccountConfirmDialogs Component
 *
 * Confirmation dialogs for account management: clearing the saved list. Removing one account
 * asks in accounts/RemoveAccountDialog.tsx.
 */

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface ClearAllConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

export function ClearAllConfirmDialog({ open, onOpenChange, onConfirm }: ClearAllConfirmDialogProps): JSX.Element {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="bg-card border-surface">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-foreground">Clear all accounts</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground/80">
            {/*
              The twin of the note above, missed when that one was corrected: this said
              "This signs you out and clears the stored credentials". removeAllSessions()
              empties the saved list and nothing else -- live sessions stay signed in
              (measured), and no credentials are stored to clear.
            */}
            Remove every account from the list saved on this device? Accounts that are
            signed in now stay signed in; sign out of one to end it.
            <span className="mt-2 block">
              Messages already stored on this device are <strong>not</strong> deleted.
            </span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="bg-transparent border-border text-foreground/80 hover:bg-accent">
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction className="bg-destructive hover:bg-destructive/90" onClick={onConfirm}>
            Clear all
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
