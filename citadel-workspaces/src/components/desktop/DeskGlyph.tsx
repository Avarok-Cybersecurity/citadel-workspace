/**
 * How an entry is drawn, the same wherever it stands (launcher, ground, taskbar, title bar,
 * menu): an app's own picture when its listing has one; otherwise its mark, initials on a tint
 * chosen by its id (lib/desktop/app-mark.ts), so two apps side by side can be told apart. The
 * desktop's own two (Files, Apps) have glyphs from the look's set. And how its name is written on a tile.
 */
import { Fragment } from 'react';
import { Folder, Info } from 'lucide-react';
import { AppIconImage } from '@/components/citadel-apps/marketplace/AppIconImage';
import { FileTypeIcon } from '@/lib/file-icons/file-icon';
import { appMark, labelPieces, type AppMark } from '@/lib/desktop/app-mark';
import { SquareActivity } from './desktop-icons';
import type { DeskEntry, RecentTile } from './desk-entries';
import { LookGlyph } from './looks/look-context';

const box = (size: number): React.CSSProperties => ({ width: `${size}px`, height: `${size}px` });

export function DeskGlyph({ entry, size }: { entry: DeskEntry; size: number }): JSX.Element {
  if (entry.icon !== null) return <AppIconImage icon={entry.icon} size={size} />;
  if (entry.app.kind === 'app') {
    const mark: AppMark = appMark(entry.app.appId, entry.name);
    return <span aria-hidden="true" className="desk-mark" data-tint={mark.tint} data-testid="desk-mark" style={{ ...box(size), fontSize: `${Math.max(9, Math.round(size * (mark.initials.length > 1 ? 0.4 : 0.5)))}px` }}>{mark.initials}</span>;
  }
  return (
    <span aria-hidden="true" className="desk-glyph" data-tone={entry.app.kind === 'files' ? 'accent' : 'hue'} style={box(size)}>
      {entry.app.kind === 'task-manager' ? <SquareActivity size={Math.round(size * 0.58)} /> : entry.app.kind === 'about' ? <Info size={Math.round(size * 0.58)} /> : <LookGlyph name={entry.app.kind === 'files' ? 'files' : 'apps'} size={Math.round(size * 0.58)} />}
    </span>
  );
}

export function RecentGlyph({ icon, size }: { icon: RecentTile['icon']; size: number }): JSX.Element {
  if (icon.kind === 'entry') return <DeskGlyph entry={icon.entry} size={size} />;
  return <span aria-hidden="true" className="desk-file" style={box(size)}><FileTypeIcon name={icon.fileName} className="h-[58%] w-[58%]" /></span>;
}

export function FolderGlyph({ size }: { size: number }): JSX.Element {
  return <span aria-hidden="true" className="desk-file desk-folder" style={box(size)}><Folder size={size * 0.62} /></span>;
}

/** A tile's label: it may wrap after a dot or a hyphen, never inside a word (labelPieces). */
export function DeskName({ name }: { name: string }): JSX.Element {
  return <span className="desk-icon-label">{labelPieces(name).map((piece: string, i: number): JSX.Element => <Fragment key={i}>{i > 0 && <wbr />}{piece}</Fragment>)}</span>;
}
