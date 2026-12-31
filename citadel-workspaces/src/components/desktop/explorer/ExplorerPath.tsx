/**
 * The path along the window's foot: each part leads to its folder, and takes what is dragged onto
 * it. Pressing beside the parts, or ⌘L, Ctrl+L or /, turns it into a field to type a path in.
 */
import { FolderTree } from '@/components/desktop/desktop-icons';
import { ChevronRight, File, Folder, HardDrive, Users, Clock, type LucideIcon } from 'lucide-react';
import { Fragment, type DragEvent } from 'react';
import { placeKey, type ExplorerPlace, type OpenStorage } from '@/lib/explorer/place';
import type { PlaceFolder, PlaceSources } from '@/lib/explorer/place-tree';
import { formatPath } from '@/lib/explorer/typed-path';
import { PathField } from './PathField';
import type { FolderDrops } from './use-folder-drops';

export interface ExplorerPathProps {
  trail: readonly PlaceFolder[];
  place: ExplorerPlace;
  /** The one entry selected, named last. */
  picked: { readonly name: string; readonly folder: boolean } | null;
  sources: PlaceSources;
  read: (storage: OpenStorage) => Promise<void>;
  onGo: (place: ExplorerPlace) => void;
  typing: boolean;
  onTyping: (typing: boolean, keep: boolean) => void;
  drops: FolderDrops;
}

function iconOf(place: ExplorerPlace): LucideIcon {
  if (place.kind === 'space') return FolderTree;
  if (place.kind === 'people') return Users;
  if (place.kind === 'recents') return Clock;
  if (place.target.path !== '/') return Folder;
  return place.target.storage.kind === 'server' ? HardDrive : Users;
}

export function ExplorerPath({ trail, place, picked, sources, read, onGo, typing, onTyping, drops }: ExplorerPathProps): JSX.Element {
  // Only a folder of the storage that is open can take what is dragged here.
  const folderOf = (to: ExplorerPlace): string | null => (to.kind === 'storage' && place.kind === 'storage' && place.target.storage.kind === to.target.storage.kind ? to.target.path : null);
  return (
    <div className="fx-foot" data-typing={typing || undefined}>
      <div className="fx-path" data-testid="files-path">
        <nav aria-label="Path" className="fx-crumbs">
          {trail.map((part: PlaceFolder, i: number): JSX.Element => {
            const Icon: LucideIcon = iconOf(part.place);
            const folder: string | null = folderOf(part.place);
            return (
              <Fragment key={placeKey(part.place)}>
                {i > 0 && <ChevronRight className="fx-sep" aria-hidden="true" />}
                <button type="button" className="fx-crumb" title={part.name} aria-current={i === trail.length - 1 ? 'page' : undefined} data-takes={(folder !== null && drops.takes === folder && i < trail.length - 1) || undefined} onClick={(): void => onGo(part.place)}
                  onDragOver={(e: DragEvent): void => drops.over(e, folder)} onDragLeave={(e: DragEvent): void => drops.over(e, null)} onDrop={(e: DragEvent): void => drops.drop(e, folder)}>
                  <Icon aria-hidden="true" /><span>{part.name}</span>
                </button>
              </Fragment>
            );
          })}
          {picked !== null && <><ChevronRight className="fx-sep" aria-hidden="true" /><span className="fx-picked" title={picked.name}>{picked.folder ? <Folder aria-hidden="true" /> : <File aria-hidden="true" />}<span>{picked.name}</span></span></>}
        </nav>
        <button type="button" className="fx-beside" aria-label="Type a path" title="Type a path" onClick={(): void => onTyping(true, false)}><span aria-hidden="true">Click to type a path</span></button>
      </div>
      {typing && <PathField path={formatPath(trail)} place={place} sources={sources} read={read} onGo={onGo} onClose={(keep: boolean): void => onTyping(false, keep)} />}
    </div>
  );
}
