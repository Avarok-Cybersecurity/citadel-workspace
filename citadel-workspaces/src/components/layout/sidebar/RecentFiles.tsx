/**
 * The files opened most recently, nested under the Files row: each row is the file and, at its right,
 * the picture of whose storage it is in (a file is a target as well as a path), then a control
 * that takes it off the list. Two files of one name in two storages read apart by that picture, and
 * by the row's name: "Q3.docx, Dana E's files". The name gives way before the picture does.
 */
import { X } from 'lucide-react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { SidebarMenu, SidebarMenuItem, SidebarMenuButton } from '@/components/ui/sidebar';
import { useSelfName, type SelfName } from '@/hooks/use-self-name';
import { FileTypeIcon } from '@/lib/file-icons/file-icon';
import { peerDisplayName, peerHandleName } from '@/lib/peer-display';
import { fileKey, type RecentFile } from '@/lib/recent-files/recent-file';
import { cn } from '@/lib/utils';
import type { KnownPeer } from './file-details';
import { rowClass } from './selected-row';
import { ACTIONS_PLACE, AVATAR_BOX, AVATAR_TEXT, QUIET_CONTROL, ROW_HEIGHT } from './sidebar-row-layout';

interface Whose {
  /** For the accessible name: "your files", "Dana E's files". */
  label: string;
  username: string;
  name: string;
}

function whose({ target, peerName }: RecentFile, self: SelfName, peerFor: (cid: bigint) => KnownPeer | undefined): Whose {
  if (target.kind === 'server') {
    const username: string = self.username ?? '';
    return { label: 'your files', username, name: self.name ?? username };
  }
  const known: KnownPeer | undefined = peerFor(target.cid);
  const name: string = known?.displayName || known?.username || peerName || peerDisplayName({ cid: target.cid });
  return { label: `${name}'s files`, username: known?.username ?? peerHandleName({ cid: target.cid }), name };
}

/** The remove control: 24px, 44px on a phone or under a finger; revealed on hover only where there is hover (index.css). */
const REMOVE: string = cn(QUIET_CONTROL, ACTIONS_PLACE, 'reveal-on-hover h-[24px] w-[24px] max-md:right-0 max-md:h-[44px] max-md:w-[44px] coarse:h-[44px] coarse:w-[44px]');

export interface RecentFilesProps {
  readonly files: readonly RecentFile[];
  readonly peerFor: (cid: bigint) => KnownPeer | undefined;
  readonly onOpen: (file: RecentFile) => void;
  readonly onRemove: (file: RecentFile) => void;
}

export function RecentFiles({ files, peerFor, onOpen, onRemove }: RecentFilesProps): JSX.Element | null {
  const self: SelfName = useSelfName();
  if (files.length === 0) return null;
  return (
    <SidebarMenu className="pl-4" aria-label="Recently opened files" data-testid="recent-files">
      {files.map((file: RecentFile) => {
        const owner: Whose = whose(file, self, peerFor);
        const key: string = fileKey(file);
        return (
          <SidebarMenuItem key={key} className="group" data-testid="recent-file">
            <SidebarMenuButton className={cn(rowClass(false), ROW_HEIGHT, 'min-w-0 pr-[32px] max-md:pr-[48px] coarse:pr-[48px]')} onClick={() => onOpen(file)}
              aria-label={`${file.name}, ${owner.label}`} title={`${file.name}, ${owner.label}`}>
              <FileTypeIcon name={file.name} className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate" data-testid="recent-file-name">{file.name}</span>
              <span aria-hidden="true" className={cn('inline-flex', AVATAR_BOX)} data-testid="recent-file-owner">
                <MemberAvatar username={owner.username} name={owner.name} className={cn(AVATAR_BOX, AVATAR_TEXT)} />
              </span>
            </SidebarMenuButton>
            <button type="button" className={REMOVE} onClick={() => onRemove(file)} aria-label={`Remove ${file.name} from recent files`} data-testid="recent-file-remove">
              <X className="h-[14px] w-[14px]" aria-hidden="true" />
            </button>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}
