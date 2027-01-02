/**
 * The launcher: what "+" is for. What this person opened lately (apps in this space, and files
 * and documents), every app that reaches the space, and the way to the App Store. Anyone who can
 * see the space can open an app here, for themselves; making an app a tab for everyone is
 * offered only to those who may change the space.
 */
import { Pin, Store } from '@/components/desktop/desktop-icons';
import { Button } from '@/components/ui/button';
import { entryKey, type DeskEntry, type RecentTile } from './desk-entries';
import { DeskGlyph, DeskName, RecentGlyph } from './DeskGlyph';
import { closeRow, LINE, row } from '@/lib/desktop/bar/own-menus';
import { useOwnMenus } from './use-own-menus';
import { LookGlyph } from './looks/look-context';

export interface LauncherProps {
  /** Newest first; empty until something has been opened. */
  recents: readonly RecentTile[];
  /** Every app that reaches this space, and the desktop's own. */
  apps: readonly DeskEntry[];
  /** False while the space's apps are still being read. */
  appsKnown: boolean;
  onOpen: (entry: DeskEntry) => void;
  onStore: () => void;
  /** Opens the desktop's style: on a phone this is where it is found. */
  onStyle: () => void;
  /** Adds the app as a tab for everyone; null for a person who may not, or for an app that is one. */
  addTabFor: (entry: DeskEntry) => (() => void) | null;
}

function AppTile({ entry, onOpen, addTab }: { entry: DeskEntry; onOpen: () => void; addTab: (() => void) | null }): JSX.Element {
  return (
    <li className="relative flex justify-center">
      <button type="button" className="desk-icon" onClick={onOpen} aria-label={`Open ${entry.name}`} title={entry.name} data-testid="launcher-app" data-kind={entry.app.kind} data-app-id={entry.app.kind === 'app' ? entry.app.appId : undefined}>
        <DeskGlyph entry={entry} size={48} />
        <DeskName name={entry.name} />
      </button>
      {addTab !== null && (
        <button
          type="button" onClick={addTab} aria-label={`Add ${entry.name} as a tab for everyone`} title="Add a tab for everyone" data-testid="launcher-add-tab"
          className="group/pin absolute left-[calc(50%+10px)] top-[-6px] flex h-[44px] w-[44px] items-center justify-center rounded-full focus-visible:outline-none"
        >
          <span className="flex h-[28px] w-[28px] items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm group-hover/pin:border-primary group-hover/pin:text-foreground group-focus-visible/pin:ring-2 group-focus-visible/pin:ring-ring"><Pin aria-hidden className="h-[14px] w-[14px]" /></span>
        </button>
      )}
    </li>
  );
}

function RecentItem({ tile }: { tile: RecentTile }): JSX.Element {
  const whole: string = tile.about === null ? tile.name : `${tile.name}, ${tile.about}`;
  return (
    <li className="flex justify-center">
      <button type="button" className="desk-icon" onClick={tile.open} aria-label={`Open ${whole}`} title={whole} data-testid="launcher-recent">
        <RecentGlyph icon={tile.icon} size={48} />
        <DeskName name={tile.name} />
      </button>
    </li>
  );
}

const HEADING: string = 'mb-[6px] text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground';
const GRID: string = 'm-0 grid list-none grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-x-[6px] gap-y-[10px] p-0';

export function Launcher({ recents, apps, appsKnown, onOpen, onStore, onStyle, addTabFor }: LauncherProps): JSX.Element {
  useOwnMenus([{ id: 'file', label: 'File', rows: [row('store', 'App Store…', onStore), row('style', 'Desktop style…', onStyle), LINE, closeRow] }]);
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="desk-launcher">
      <div className="min-h-0 flex-1 overflow-y-auto p-[16px]">
        <section aria-labelledby="launcher-recent">
          <h2 id="launcher-recent" className={HEADING}>Recent</h2>
          {recents.length === 0
            ? <p className="mb-[16px] text-[13px] text-muted-foreground">Apps and files you open show up in this row.</p>
            : <ul className={`${GRID} mb-[16px]`}>{recents.map((tile: RecentTile): JSX.Element => <RecentItem key={tile.key} tile={tile} />)}</ul>}
        </section>
        <section aria-labelledby="launcher-apps">
          <h2 id="launcher-apps" className={`${HEADING} mb-[10px]`}>Apps in this space</h2>
          <ul className={GRID}>{apps.map((entry: DeskEntry): JSX.Element => <AppTile key={entryKey(entry)} entry={entry} onOpen={(): void => onOpen(entry)} addTab={addTabFor(entry)} />)}</ul>
          {!appsKnown && <p role="status" className="mt-[8px] text-[13px] text-muted-foreground">Looking for this space’s apps…</p>}
        </section>
      </div>
      <footer className="flex flex-none items-center justify-between gap-[12px] border-t border-border bg-muted/60 px-[16px] py-[10px]">
        <Button type="button" variant="outline" onClick={onStyle} className="h-[44px] min-w-0 shrink gap-[8px]" data-testid="launcher-style"><LookGlyph name="style" size={16} /><span className="truncate">Desktop style</span></Button>
        <Button type="button" onClick={onStore} className="h-[44px] shrink-0 gap-[8px]" data-testid="launcher-store"><Store aria-hidden className="h-[16px] w-[16px]" />App Store</Button>
      </footer>
    </div>
  );
}
