/** One place of the graph: its circle, holding a drawing of this person's desktop there when there is one, its name, and the control that folds it. */
import { memo, type CSSProperties } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { shownRect } from '@/lib/desktop/window-geometry';
import { thingsOn } from '@/lib/desktop/desk-things';
import type { OrgBox, OrgPlace } from '@/lib/desktop/org-layout';
import type { Area, DeskState, DeskWindow, Rect } from '@/lib/desktop/window-types';

export interface OrgNodeProps {
  place: OrgPlace; box: OrgBox; area: Area;
  /** This person's desktop there; null when there is none worth a drawing. */
  desk: DeskState | null;
  state: 'here' | 'open' | 'saved' | null;
  unfolded: boolean; faded: boolean; mark: 'target' | 'refused' | null; closable: boolean; first: boolean;
  onPress: (id: string) => void; onHover: (id: string | null) => void; onFocus: (id: string) => void; onFold: (id: string) => void; onClose: (id: string) => void;
}
const box = (r: Rect): CSSProperties => ({ left: r.x, top: r.y, width: r.w, height: r.h });

/** Where the windows are, as plain shapes: no name and nothing of what is in them. */
function Drawing({ desk, area }: { desk: DeskState; area: Area }): JSX.Element {
  const drawn: DeskWindow[] = desk.windows.filter((w: DeskWindow): boolean => !w.minimised);
  // A phone keeps the windows where a larger screen had them: the drawing is as wide as they are.
  const room: Area = { w: Math.max(area.w, ...drawn.map((w: DeskWindow): number => w.rect.x + w.rect.w)), h: Math.max(area.h, ...drawn.map((w: DeskWindow): number => w.rect.y + w.rect.h)) };
  // The disc is round: it is as wide as the desktop is from corner to corner, so that no window is cut off by its edge.
  const across: number = Math.hypot(room.w, room.h);
  return (
    <svg aria-hidden="true" className="org-drawing" viewBox={`${(room.w - across) / 2} ${(room.h - across) / 2} ${across} ${across}`} data-testid="org-drawing">
      {drawn.map((w: DeskWindow): JSX.Element => {
        const r: Rect = shownRect(w, room);
        return <g key={w.id}><rect className="org-shape" x={r.x} y={r.y} width={r.w} height={r.h} rx={24} /><rect className="org-shape-bar" x={r.x} y={r.y} width={r.w} height={Math.min(r.h, 90)} rx={24} /></g>;
      })}
    </svg>
  );
}

const SAID: Record<'here' | 'open' | 'saved', string> = { here: ', you are here', open: ', your desktop is open here', saved: ', your desktop here is closed and saved' };

export const OrgNode: React.MemoExoticComponent<(props: OrgNodeProps) => JSX.Element> = memo(function OrgNode({ place, box: at, area, desk, state, unfolded, faded, mark, closable, first, onPress, onHover, onFocus, onFold, onClose }: OrgNodeProps): JSX.Element {
  return (
    <div className="org-place" data-depth={Math.min(at.depth, 2)} data-state={state ?? 'none'} data-faded={faded} data-mark={mark ?? undefined} data-testid="org-place" data-place={place.id}>
      <button type="button" className="org-disc" style={box(at.disc)} tabIndex={first ? 0 : -1} data-org-disc={place.id} aria-label={`${place.name}, ${place.kind}${state === null ? '' : SAID[state]}`} aria-current={state === 'here' ? 'true' : undefined}
        onClick={(): void => onPress(place.id)} onPointerEnter={(e): void => { if (e.pointerType !== 'touch') onHover(place.id); }} onPointerLeave={(): void => onHover(null)} onFocus={(): void => onFocus(place.id)}>
        {desk !== null && desk.windows.some((w: DeskWindow): boolean => !w.minimised) ? <Drawing desk={desk} area={area} /> : <span aria-hidden="true" className="org-initial">{place.name.trim().slice(0, 1).toUpperCase()}</span>}
      </button>
      <span aria-hidden="true" className="org-name" style={box(at.name)}><span>{place.name}</span>
        {state !== null && <small>{state === 'here' ? 'You are here' : state === 'open' ? 'Open' : `${desk === null ? 0 : thingsOn(desk)} saved`}</small>}</span>
      {closable && <button type="button" className="org-x" style={{ left: at.disc.x + at.disc.w - 20, top: at.disc.y - 24 }} aria-label={`Save and close your desktop in ${place.name}`} title="Save and close" tabIndex={-1} data-testid="org-x" onClick={(): void => onClose(place.id)}><span><X aria-hidden className="h-[14px] w-[14px]" /></span></button>}
      {at.fold !== null && <button type="button" className="org-fold" style={box(at.fold)} tabIndex={-1} aria-expanded={unfolded} aria-label={`${unfolded ? 'Fold' : 'Unfold'} ${place.name}, ${place.inside} inside`} data-testid="org-fold" onClick={(): void => onFold(place.id)}>
        <span>{unfolded ? <ChevronUp aria-hidden className="h-[14px] w-[14px]" /> : <><ChevronDown aria-hidden className="h-[14px] w-[14px]" />{place.inside}</>}</span></button>}
    </div>
  );
});
