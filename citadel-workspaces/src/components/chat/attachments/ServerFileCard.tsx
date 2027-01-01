/**
 * A file shared in a node's chat, as its bubble shows it: the picture itself when its bytes are
 * one, otherwise the type's icon, then the name, size and where it is kept, a Download that
 * saves the original bytes under the sender's name, sanitised, and the file's menu (Open in the
 * app that opens it, Download), which a right-click on the card opens too.
 */
import { Trace } from '@/components/loading/Trace';
import { useContext, useMemo } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatBytes } from '@/lib/format-bytes';
import { FileTypeIcon } from '@/lib/file-icons/file-icon';
import type { SharedFile } from '@/lib/chat/attachments/shared-file';
import { useSharedFile, type SharedFileView } from './use-shared-file';
import { useChatFileOpening, type ChatFileOpening, type ChatFileSource } from './use-chat-file-opening';
import { ChatFileMenu } from './ChatFileMenu';
import { ChatFileOpened } from './ChatFileOpened';
import { AttachmentIOContext } from './attachment-io';

export function ServerFileCard({ file }: { file: SharedFile }): JSX.Element {
  const view: SharedFileView = useSharedFile(file);
  const source: ChatFileSource = useMemo((): ChatFileSource => (
    { name: file.name, mime: file.mime, fileId: `chat-file:${file.id}`, read: view.read, download: view.download }
  ), [file, view.read, view.download]);
  const opening: ChatFileOpening = useChatFileOpening(source);
  const where: string | null = useContext(AttachmentIOContext)?.where ?? null;
  return (
    <div data-testid="server-file" className="min-w-0" onContextMenu={opening.onContextMenu}>
      {view.pictureUrl !== null && (
        <img
          src={view.pictureUrl}
          alt={file.name}
          data-testid="server-file-picture"
          className="mb-2 block max-h-[240px] max-w-full rounded-md object-contain"
        />
      )}
      {/* Wraps: in a phone's bubble the name kept a 41px column beside two 44px buttons, a letter a line. */}
      <div className="flex flex-wrap items-center gap-2">
        {view.pictureUrl === null && <span aria-hidden="true" className="shrink-0"><FileTypeIcon name={file.name} className="h-5 w-5" /></span>}
        <div className="min-w-0 flex-1 basis-[140px]">
          <p className="font-medium break-all">{file.name}</p>
          <p className="text-xs">{formatBytes(file.size)}{where !== null && ` · ${where}`}</p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {view.download !== null && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={view.download}
              disabled={view.busy}
              aria-label={`Download ${file.name}`}
              data-testid="server-file-download"
              className="h-[44px] w-[44px] shrink-0"
            >
              {view.busy ? <Trace className="h-4 w-4" label="Downloading" /> : <Download className="h-4 w-4" />}
            </Button>
          )}
          <ChatFileMenu name={file.name} opening={opening} download={view.download} />
        </div>
      </div>
      <ChatFileOpened source={source} opening={opening} />
      {view.failure !== null && <p role="alert" className="mt-1 text-xs text-destructive">{view.failure}</p>}
    </div>
  );
}
