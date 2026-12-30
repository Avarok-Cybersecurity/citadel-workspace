/**
 * One zoom out: the desktops of a level, as tiles. The level's own desktop first, then the spaces
 * inside it that this person may see. A tile says what the page knows: the space's name, its
 * level's name, and the windows this person left open there on this device. It knows nothing of
 * who else is there, so it says nothing of it. Pressing the tile you are on zooms back in; any
 * other goes to that space's desktop.
 */
import type { MapLevel, MapTile } from '@/lib/desktop/desk-map';
import type { WindowApp } from '@/lib/desktop/window-types';
import { appKey } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import { Contours } from './Altitude';
import type { DeskChromeProps } from '../desk-look';

/** Glyphs drawn on a tile; the rest are counted in its name. */
const SHOWN: number = 8;

function Tile({ tile, entryFor, onPress }: { tile: MapTile; entryFor: DeskChromeProps['entryFor']; onPress: () => void }): JSX.Element {
  const open: DeskEntry[] = tile.apps.map((app: WindowApp): DeskEntry => entryFor(app));
  const what: string = `${tile.kind} · ${tile.own ? 'its own desktop' : 'desktop'}`;
  const shown: string = tile.own ? `${tile.name} desktop` : tile.name;
  const said: string = [shown, what, open.length === 0 ? null : `You left open: ${open.map((e: DeskEntry): string => e.name).join(', ')}`, tile.here ? 'You are here' : null].filter((part: string | null): boolean => part !== null).join('. ');
  return (
    <li>
      <button type="button" className="desk-tile" aria-label={said} aria-current={tile.here ? 'true' : undefined} onClick={onPress} data-testid="desk-tile">
        <span className="desk-tile-view" aria-hidden="true">
          {open.slice(0, SHOWN).map((entry: DeskEntry, i: number): JSX.Element => <span key={appKey(tile.apps[i])} title={entry.name}><DeskGlyph entry={entry} size={30} /></span>)}
        </span>
        <span className="desk-tile-name">{shown}</span>
        <span className="desk-tile-kind">{what}</span>
        {tile.here && <span className="desk-tile-here">You are here</span>}
      </button>
    </li>
  );
}

export function MapView({ levels, depth, onDepth, onDesk, entryFor }: DeskChromeProps): JSX.Element | null {
  const level: MapLevel | undefined = levels[depth - 1];
  if (level === undefined) return null;
  const inside: number = level.tiles.length - 1;
  return (
    <section key={level.nodeId} className="desk-map" aria-label={`The desktops of ${level.name}`} data-testid="desk-map">
      <Contours />
      <h2 className="desk-map-title">{level.name}</h2>
      <p className="desk-map-about">{level.kind}. Its own desktop{inside === 0 ? '.' : ` first, then the ${inside === 1 ? 'one desktop' : `${inside} desktops`} you can see inside it.`}</p>
      <ul className="desk-tiles">
        {level.tiles.map((tile: MapTile): JSX.Element => <Tile key={`${tile.own ? 'own' : 'in'}:${tile.nodeId}`} tile={tile} entryFor={entryFor} onPress={(): void => (tile.here ? onDepth(0) : onDesk(tile.nodeId))} />)}
      </ul>
    </section>
  );
}
