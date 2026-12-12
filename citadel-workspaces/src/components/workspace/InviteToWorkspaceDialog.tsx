/**
 * The sidebar's "Invite someone" dialog: the invite panel (InvitePanel), in a dialog.
 */
import { UserPlus } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { INVITE_HOW, InvitePanel } from './InvitePanel';

interface InviteToWorkspaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceName: string;
  /** The connection record's address, when it has one; the tab's selection is asked otherwise. */
  serverAddress: string | undefined;
}

export function InviteToWorkspaceDialog({ open, onOpenChange, workspaceName, serverAddress }: InviteToWorkspaceDialogProps): JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5" aria-hidden="true" />
            Invite someone to {workspaceName}
          </DialogTitle>
          <DialogDescription>{INVITE_HOW}</DialogDescription>
        </DialogHeader>
        <InvitePanel active={open} serverAddress={serverAddress} />
      </DialogContent>
    </Dialog>
  );
}
