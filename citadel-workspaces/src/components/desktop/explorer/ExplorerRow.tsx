/**
 * One entry of the list, or one tile of the grid. It draws and reports nothing: presses, keys and
 * drags are heard once, by the list it stands in (ExplorerList), which knows it by its index.
 * Every name is text, whoever wrote it.
 */
import { FolderTree } from '@/components/desktop/desktop-icons';
import { Folder, Users, type LucideIcon } from 'lucide-react';
import { memo } from 'react';
import { PendingMark } from '@/components/file-manager/ItemGlyphs';
import { VFSRenameInput } from '@/components/file-manager/VFSRenameInput';
import { FileTypeIcon } from '@/lib/file-icons/file-icon';
import type { EntryIcon, ExplorerEntry } from '@/lib/explorer/entries';
import { changedAt, sizeOf, underName, type DateWords } from '@/lib/explorer/entry-words';

const PLATES: Record<Exclude<EntryIcon, 'file'>, LucideIcon> = { folder: Folder, people: Users, space: FolderTree };

function EntryPlate({ entry }: { entry: ExplorerEntry }): JSX.Element {
  if (entry.icon === 'file') return <span className="fx-plate"><FileTypeIcon name={entry.name} className="h-full w-full" /></span>;
  const Icon: LucideIcon = PLATES[entry.icon];
  return <span className="fx-plate" data-filled="true"><Icon aria-hidden="true" /></span>;
}

export interface Renaming { readonly onName: (name: string) => void; readonly onCancel: () => void }

export interface ExplorerRowProps {
  entry: ExplorerEntry;
  index: number;
  id: string;
  as: 'row' | 'tile';
  /** A row's own place in the list; a tile stands in its line instead. */
  top: number;
  height: number;
  shaded: boolean;
  selected: boolean;
  /** The keys act from here. */
  cursor: boolean;
  /** It is all that is selected. */
  only: boolean;
  cut: boolean;
  /** Files held over it would go into it. */
  takes: boolean;
  /** Who has not confirmed a change to it yet; null for nobody. */
  waitsFor: string | null;
  narrow: boolean;
  draggable: boolean;
  now: number;
  words: DateWords;
  renaming: Renaming | null;
}

function Name({ entry, waitsFor, narrow, now, words, renaming }: Pick<ExplorerRowProps, 'entry' | 'waitsFor' | 'narrow' | 'now' | 'words' | 'renaming'>): JSX.Element {
  if (renaming !== null) return <span className="fx-rename"><VFSRenameInput currentName={entry.name} isDirectory={entry.icon === 'folder'} onConfirm={renaming.onName} onCancel={renaming.onCancel} /></span>;
  return (
    <span className="fx-words">
      <span className="fx-first"><span className="fx-text" title={entry.name}>{entry.name}</span>{entry.note !== null && <span className="fx-note">{entry.note}</span>}{waitsFor !== null && <PendingMark peer={waitsFor} />}</span>
      {narrow && <span className="fx-sub">{underName(entry, now, words)}</span>}
    </span>
  );
}

export const ExplorerRow: React.MemoExoticComponent<(props: ExplorerRowProps) => JSX.Element> = memo(function ExplorerRow(props: ExplorerRowProps): JSX.Element {
  const { entry, index, id, as, top, height, shaded, selected, cursor, only, cut, takes, narrow, draggable, now, words, renaming } = props;
  const shared: Record<string, unknown> = {
    id, 'data-index': index, 'data-key': entry.key, 'data-cut': cut || undefined, 'data-cursor': cursor || undefined, 'data-only': only || undefined, 'data-takes': takes || undefined,
    'aria-selected': selected, draggable: draggable && renaming === null, 'data-testid': 'files-entry',
  };
  if (as === 'tile') return <div role="gridcell" className="fx-tile" {...shared}><EntryPlate entry={entry} /><Name {...props} /></div>;
  return (
    <div role="row" aria-rowindex={index + 2} className="fx-row" data-shaded={shaded || undefined} style={{ transform: `translateY(${top}px)`, height }} {...shared}>
      <div role="gridcell" className="fx-name"><EntryPlate entry={entry} /><Name {...props} /></div>
      {!narrow && <>
        <div role="gridcell" className="fx-date">{changedAt(entry.at, now, words)}</div>
        <div role="gridcell" className="fx-size">{sizeOf(entry)}</div>
        <div role="gridcell" className="fx-kind">{entry.kind}</div>
      </>}
    </div>
  );
});
