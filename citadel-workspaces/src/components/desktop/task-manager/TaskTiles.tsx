/** The six large icons: each says its figure, and chooses what the list and the foot are about. */
import { useRef, type KeyboardEvent, type RefObject } from 'react';
import type { PageId } from '@/lib/desktop/task-manager/columns';
import type { Tile } from '@/lib/desktop/task-manager/pages';
import { PageIcon } from './task-icons';

const STEP: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowLeft: -1 };

export function TaskTiles({ tiles, page, panel, onPage }: { tiles: readonly Tile[]; page: PageId; panel: string; onPage: (to: PageId) => void }): JSX.Element {
  const list: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step: number | undefined = STEP[event.key];
    if (step === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const to: PageId = tiles[(tiles.findIndex((t: Tile): boolean => t.id === page) + step + tiles.length) % tiles.length].id;
    onPage(to);
    list.current?.querySelector<HTMLElement>(`[data-page='${to}']`)?.focus();
  };
  return (
    // eslint-disable-next-line jsx-a11y/interactive-supports-focus -- its tabs take the keyboard, one of them at a time
    <div ref={list} className="tm-tiles" role="tablist" aria-label="What to look at" onKeyDown={onKey}>
      {tiles.map(({ id, label, words, scale, measured }: Tile): JSX.Element => (
        <button key={id} type="button" role="tab" className="tm-tile" data-page={id} aria-selected={id === page} aria-controls={panel} tabIndex={id === page ? 0 : -1} onClick={(): void => onPage(id)} data-testid={`tm-tile-${id}`}>
          <span className="tm-ti"><PageIcon page={id} /></span>
          <span className="tm-tl">{label}</span>
          <span className="tm-tv" data-measured={measured}>{words}</span>
          {scale !== '' && <span className="tm-ts">{scale}</span>}
        </button>
      ))}
    </div>
  );
}
