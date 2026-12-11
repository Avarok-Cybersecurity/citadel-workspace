import React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { PermissionManager } from './PermissionManager';

interface PermissionManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** The read-only "Role permissions" reference, in a dialog. See PermissionManager. */
export const PermissionManagerModal: React.FC<PermissionManagerModalProps> = ({ isOpen, onClose }) => {
  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      {/* `sr-only` on the default Radix close button keeps the dialog's
          built-in dismiss control in the keyboard tab order and the
          a11y tree while leaving the borderless overlay design intact; the
          visible way out is the reference's own Close button. */}
      {/* Width tuned to fit the 5-column matrix (200px label column + 4 role
          columns at min-w-[90px] each, plus padding), with slack for a longer
          label; below that the table scrolls inside its own container. */}
      {/* Named. Radix warns about a missing title and the reader announces just
          "dialog"; the heading it needs is the h2 inside PermissionManager. */}
      <DialogContent
        aria-label="Role permissions"
        // A transparent holder: the card inside draws itself.
        data-surface="none"
        className="max-w-3xl p-0 bg-transparent border-0 shadow-none [&>button]:sr-only"
      >
        {/* Radix asks for a title and a description as elements, and logs when a dialog has neither:
            an aria-label names it for a reader but does not answer that. The visible heading is the
            h2 inside PermissionManager; these are for assistive technology only. */}
        <DialogTitle className="sr-only">Role permissions</DialogTitle>
        <DialogDescription className="sr-only">What each role in this workspace may do.</DialogDescription>
        <PermissionManager onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
};
