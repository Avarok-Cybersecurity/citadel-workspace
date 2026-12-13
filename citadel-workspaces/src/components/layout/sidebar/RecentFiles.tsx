/**
 * The recent files, nested under the Files row: each row is the file and, at its far right, the picture
 * of the person whose file it is (files are stored relative to a target user as well as a path). Two
 * files of one name from two people read apart by that picture, and by the row's name: "Untitled.png,
 * Dana E's files". The name gives way before the picture does; the picture is the member list's.
 */
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { ScrollArea } from '@/components/ui/scroll-area';
import { SidebarMenu, SidebarMenuItem, SidebarMenuButton } from '@/components/ui/sidebar';
import { useSelfName, type SelfName } from '@/hooks/use-self-name';
import { FileTypeIcon } from '@/lib/file-icons/file-icon';
import { formatBytes } from '@/lib/format-bytes';
import { peerHandleName } from '@/lib/peer-display';
import { cn } from '@/lib/utils';
import type { FileDetails, FileTarget } from './file-details';
import { rowClass } from './selected-row';
import { AVATAR_BOX, AVATAR_TEXT, ROW_HEIGHT } from './sidebar-row-layout';

interface Whose {
  /** For the accessible name: "your files", "Dana E's files". */
  label: string;
  username: string;
  name: string;
}

function whose(target: FileTarget, self: SelfName): Whose {
  if (target.kind === 'self') {
    const username: string = self.username ?? '';
    return { label: 'your files', username, name: self.name ?? username };
  }
  return { label: `${target.name}'s files`, username: target.username ?? peerHandleName({ cid: target.cid }), name: target.name };
}

export interface RecentFilesProps {
  readonly files: readonly FileDetails[];
  readonly onOpen: (file: FileDetails) => void;
}

export function RecentFiles({ files, onOpen }: RecentFilesProps): JSX.Element | null {
  const self: SelfName = useSelfName();
  if (files.length === 0) return null;
  return (
    <ScrollArea className="max-h-[30vh]">
      <SidebarMenu className="pl-4" aria-label="Downloaded to this device" data-testid="recent-files">
        {files.map((file: FileDetails) => {
          const owner: Whose = whose(file.target, self);
          return (
            <SidebarMenuItem key={file.id} data-testid={`file-item-${file.id}`}>
              <SidebarMenuButton className={cn(rowClass(false), ROW_HEIGHT, 'min-w-0')} onClick={() => onOpen(file)}
                aria-label={`${file.name}, ${owner.label}`} title={`${file.name} (${formatBytes(file.size)}), ${owner.label}`}>
                <FileTypeIcon name={file.name} className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate" data-testid="recent-file-name">{file.name}</span>
                <span aria-hidden="true" className={cn('inline-flex', AVATAR_BOX)} data-testid="recent-file-owner">
                  <MemberAvatar username={owner.username} name={owner.name} className={cn(AVATAR_BOX, AVATAR_TEXT)} />
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </ScrollArea>
  );
}
