import { InlineChatItemBubble } from '@/components/ui/inline-chat-item-bubble';
import { FileTypeIcon } from '@/lib/file-icons/file-icon';
import type { StagedFile } from '@/lib/chat/staged-files';

/** The files waiting to go with the next Send, one bubble each, above the message box. */
export function StagedFilesStrip({ files, onRemove }: { files: readonly StagedFile[]; onRemove: (id: number) => void }): JSX.Element | null {
  if (files.length === 0) return null;
  return (
    <ul aria-label="Files to send with your message" data-testid="staged-files" className="mb-2 flex min-w-0 flex-wrap gap-2">
      {files.map((staged: StagedFile): JSX.Element => (
        <li key={staged.id} className="flex min-w-0 max-w-full">
          <InlineChatItemBubble
            icon={<FileTypeIcon name={staged.file.name} className="h-[22px] w-[22px]" />}
            label={staged.file.name}
            onClear={(): void => onRemove(staged.id)}
          />
        </li>
      ))}
    </ul>
  );
}
