/**
 * "Are you sure" before an account is removed: it is deleted from its workspace and from this
 * device, and that cannot be undone. Cancel has the focus (an AlertDialog's own rule), Escape and
 * the backdrop cancel, and the one red button names what it does. A phone gets a bottom sheet, as
 * the connection dialog does.
 *
 * An administrator is told before confirming that the workspace may be left without one: the
 * workspace server keeps no rule against it (its member records outlive the account's deletion).
 */
import { useState } from 'react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import type { RemovalTarget } from '@/lib/accounts/remove-account';

export interface RemovalCandidate extends RemovalTarget {
  /** This device last saw the account administer its workspace. */
  readonly administers: boolean;
}

interface RemoveAccountDialogProps {
  candidate: RemovalCandidate | null;
  onCancel: () => void;
  onConfirm: (candidate: RemovalCandidate) => void;
}

const SHEET: string = cn(
  'bg-card border-surface sm:max-w-[440px]',
  'max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:w-full max-sm:max-w-none',
  'max-sm:rounded-none max-sm:rounded-t-[20px] max-sm:border-x-0 max-sm:border-b-0',
  'max-sm:pb-[calc(24px+env(safe-area-inset-bottom,0px))]',
  'max-sm:data-[state=open]:slide-in-from-left-0 max-sm:data-[state=open]:slide-in-from-top-0 max-sm:data-[state=open]:slide-in-from-bottom-full max-sm:data-[state=open]:zoom-in-100',
  'max-sm:data-[state=closed]:slide-out-to-left-0 max-sm:data-[state=closed]:slide-out-to-top-0 max-sm:data-[state=closed]:slide-out-to-bottom-full max-sm:data-[state=closed]:zoom-out-100',
);
const ACTION: string = 'min-h-[44px] max-sm:w-full';

export function RemoveAccountDialog({ candidate, onCancel, onConfirm }: RemoveAccountDialogProps): JSX.Element {
  // Kept while the dialog closes, so its words don't change on the way out.
  const [shown, setShown] = useState<RemovalCandidate | null>(candidate);
  if (candidate !== null && candidate !== shown) setShown(candidate);
  return (
    <AlertDialog open={candidate !== null} onOpenChange={(open: boolean): void => { if (!open) onCancel(); }}>
      <AlertDialogContent className={SHEET} data-testid="remove-account-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-foreground">Remove {shown?.username}?</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground/80">
            {shown?.signedIn === false
              ? <>This removes {shown.username} on {shown.server} from this device only.</>
              : <>This deletes the account {shown?.username} from {shown?.server} and from this device. It can&apos;t be undone.</>}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {shown?.signedIn === false && (
          <p className="text-sm text-foreground" data-testid="remove-account-files-note">
            Files stored from this device may not open anywhere else afterwards. Keep your recovery phrase, including any old one.
          </p>
        )}
        {shown?.administers === true && shown.signedIn && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground" data-testid="remove-account-admin-warning">
            {shown.username} administers {shown.server}. If it is the workspace&apos;s only owner or admin, the workspace is left with none, and nobody can manage it.
          </p>
        )}
        <AlertDialogFooter className="max-sm:gap-2">
          <AlertDialogCancel className={cn(ACTION, 'bg-transparent border-border text-foreground/80 hover:bg-accent')} data-testid="remove-account-cancel">Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={cn(ACTION, 'bg-destructive text-destructive-foreground hover:bg-destructive/90')}
            data-testid="remove-account-confirm"
            onClick={(): void => { if (candidate !== null) onConfirm(candidate); }}
          >
            Remove account
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
