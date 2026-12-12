/**
 * What happened to a file someone sent you.
 *
 * This used to be a preview dialog, and every control in it operated on a path
 * the browser can never resolve. A completed P2P transfer records
 * `downloadPath` — where the INTERNAL SERVICE, on its own filesystem, wrote the
 * file. The dialog treated it as a URL:
 *
 *   txt/md   rendered the path string as the document body, so a user asking
 *            to read their notes read "/root/.citadel/downloads/notes.txt"
 *   pdf      iframed the path against the page origin — a 404 and a blank frame
 *   xlsx/doc iframed view.officeapps.live.com with the path as `src`, which the
 *            CSP blocks outright and which Microsoft could not have fetched
 *   Download  set an anchor href to the path — another origin-relative 404
 *
 * There is no route from the browser to that file: the agent is a separate
 * process with its own filesystem, and the direct-P2P path deliberately writes
 * there rather than streaming bytes into the page. So the dialog now says what
 * is true — the file arrived, here is what it is, here is where it landed —
 * with the path copyable.
 *
 * Where no Citadel App opens the file's type, the dialog's first action is Open: the agent opens
 * it with the computer's own app (Reveal in folder for a program or script), or, where the agent
 * is in the page, the browser is handed it (SavedFileActions). Where an app opens it, the dialog is as it was.
 */

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Calendar, Check, Copy, HardDrive, User } from 'lucide-react';
import { FileTypeIcon } from '@/lib/file-icons/file-icon';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { formatFileSize } from '@/lib/utils';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { useMemo } from 'react';
import type { FileDetails } from './file-details';
import { SavedFileActions } from './SavedFileActions';
import { useFileOpeners, type FileOpeners } from '@/lib/citadel-apps/openers/file-openers-context';
import { openersFor } from '@/lib/citadel-apps/openers/openers';
import { extensionOf } from '@/lib/citadel-apps/openers/file-extension';
import { savedFileOffer, type SavedFileOffer } from '@/lib/received-files/saved-file-offer';
import type { SavedFileIO } from '@/lib/received-files/saved-file-io';
import { keptWhere, type FileAccess } from '@/lib/received-files/file-access';

interface FilePreviewDialogProps {
  file: FileDetails | null;
  isOpen: boolean;
  onClose: () => void;
  /** Why the file could not be handed to the browser, when this dialog stands in for that. */
  failure: string | null;
  /** The agent's open and reveal, and the browser's hand-off. */
  io: SavedFileIO;
}

function SavedLocation({ path }: { path: string }): JSX.Element {
  const { copied, copy: copyText } = useCopyToClipboard();

  if (!path) {
    // Reached when a transfer completed without reporting a path. Saying so is
    // better than an empty field the user reads as "nowhere".
    return (
      <p className="text-sm text-muted-foreground">
        The agent did not report where this file was saved.
      </p>
    );
  }

  // The result is not needed here: a refusal is toasted by useCopyToClipboard,
  // and success shows as the control's `copied` tick.
  const copy = (): void => { void copyText(path); };

  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        Saved by your local agent to:
      </p>
      <div className="flex items-start gap-2">
        <code className="flex-1 break-all rounded bg-muted px-2 py-1 text-xs text-foreground">
          {path}
        </code>
        <Button
          variant="outline"
          size="sm"
          className="coarse:min-w-[44px]"
          onClick={copy}
          aria-label={copied ? 'File path copied' : 'Copy file path'}
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        </Button>
      </div>
    </div>
  );
}

/** What this file's dialog offers, from the apps here that open its type. */
function useOffer(file: FileDetails | null, access: FileAccess): SavedFileOffer | null {
  const { available, lastChoices }: FileOpeners = useFileOpeners();
  return useMemo((): SavedFileOffer | null => {
    if (file === null) return null;
    const appsOpening: number = openersFor(file.name, available, lastChoices.of(extensionOf(file.name))).apps.length;
    return savedFileOffer({ key: file.agentKey, appsOpening, access });
  }, [file, available, lastChoices, access]);
}

export const FilePreviewDialog = ({ file, isOpen, onClose, failure, io }: FilePreviewDialogProps): JSX.Element | null => {
  const offer: SavedFileOffer | null = useOffer(file, io.access);
  if (!file || offer === null) return null;
  const where: string | null = keptWhere(file.savedTo, io.access);

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="bg-card border-surface text-foreground max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xs font-medium">
            <FileTypeIcon name={file.name} className="h-5 w-5" />
            {file.name}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {failure !== null && (
            <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-foreground">
              This file could not be opened: {failure}
            </p>
          )}
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            {file.sender.username ? (
              <MemberAvatar username={file.sender.username} name={file.sender.name} />
            ) : (
              <User className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{file.provenance}</span>
          </div>

          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Calendar className="h-4 w-4" aria-hidden="true" />
            <span>{file.createdAt}</span>
          </div>

          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <HardDrive className="h-4 w-4" aria-hidden="true" />
            <span>
              {formatFileSize(file.size)}
              {file.type && file.type !== 'Unknown' ? ` · ${file.type}` : ''}
            </span>
          </div>

          <SavedFileActions name={file.name} size={file.size} offer={offer} io={io} />

          {where !== null
            ? <p className="text-sm text-muted-foreground">{where}</p>
            : <SavedLocation path={file.savedTo} />}
        </div>
      </DialogContent>
    </Dialog>
  );
};
