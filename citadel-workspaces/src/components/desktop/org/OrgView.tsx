/**
 * The organisation, over the desktops: every place this person may enter, the workspace on top,
 * and their own desktops in it. One component in every look and on a phone. It is told what is
 * on each desktop and asks for what is done; it sends nothing anywhere.
 */
import { isEnterCommit } from '@/lib/keyboard-commit';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type RefObject } from 'react';
import { Maximize, Minus, Plus, Search } from 'lucide-react';
import type { OrgBox, OrgLine, OrgPlace } from '@/lib/desktop/org-layout';
import { CARD_W, cardAt, firstView, placeAt, showing, wholeView, zoomed, ZOOM_STEP, type OrgView as View } from '@/lib/desktop/org-view';
import { cardsOf, nameOfCard, type DeskCard } from '@/lib/desktop/desk-cards';
import { thingsOn, thingsWords } from '@/lib/desktop/desk-things';
import type { MapNode } from '@/lib/desktop/desk-map';
import type { WindowAt } from '@/lib/desktop/desks';
import type { DeskState, DeskWindow, WindowApp } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../desk-entries';
import { useDeskPorts } from '../desk-ports';
import type { OrganisationProps } from '../looks/desk-look';
import { OrgCard, type DeskThere } from './OrgCard';
import { OrgNode } from './OrgNode';
import type { OrgPorts } from './org-ports';
import { placeByKey, useOrgPlaces, type OrgFilter, type OrgPlaces } from './use-org-places';
import { useOrgView, type OrgViewLive } from './use-org-view';
import './org.css';

export interface OrgViewProps extends OrganisationProps {
  /** The place whose desktop the person is on, or whose apps their private one runs with. */
  readonly here: string;
  readonly onPlaceDesk: boolean;
  readonly node: (id: string) => MapNode | null;
  readonly ports: OrgPorts;
  /** What is on this person's desktop in a place, open or closed. */
  readonly deskIn: (id: string) => { readonly desk: DeskState; readonly open: boolean } | null;
  readonly entryFor: (app: WindowApp) => DeskEntry;
  readonly appOf: (window: WindowAt) => WindowApp | null;
  readonly onEnter: (id: string) => void;
  readonly onPut: (window: WindowAt, id: string) => void;
  readonly onCloseDesk: (id: string) => void;
  readonly say: (text: string) => void;
}
const HOVER_MS: number = 180;
const LEAVE_MS: number = 240;
const UNFOLD_MS: number = 600;
const cancelled = (): void => undefined;

export function OrgView(p: OrgViewProps): JSX.Element {
  const { area, hand, parked, onClose, phone, here, node, ports, deskIn, entryFor, appOf, onEnter, onPut, say } = p;
  const { clock } = useDeskPorts();
  const stage: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const world: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const field: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string>('');
  const [filter, setFilter] = useState<OrgFilter>(null);
  const [card, setCard] = useState<{ readonly id: string; readonly pinned: boolean } | null>(null);
  const [tall, setTall] = useState<number>(260);
  const [target, setTarget] = useState<string | null>(null);
  const [at, setAt] = useState<string>(here);

  const mine: ReadonlyMap<string, 'open' | 'saved'> = useMemo((): ReadonlyMap<string, 'open' | 'saved'> => {
    const found: Map<string, 'open' | 'saved'> = new Map();
    const walk = (id: string): void => { const n: MapNode | null = node(id); if (n === null || found.has(`#${id}`)) return; const d: ReturnType<typeof deskIn> = deskIn(id); if (d !== null && (d.open || thingsOn(d.desk) > 0)) found.set(id, d.open ? 'open' : 'saved'); n.children.forEach(walk); };
    let top: string = here;
    for (let i: number = 0; i < 64 && node(node(top)?.parent ?? '') !== null; i += 1) top = node(top)?.parent ?? top;
    walk(top);
    return found;
  }, [node, deskIn, here]);
  const among: ReadonlySet<string> | null = useMemo((): ReadonlySet<string> | null => (filter === null ? null : new Set([...mine].filter(([, s]: [string, string]): boolean => s === filter).map(([id]: [string, string]): string => id))), [filter, mine]);
  const places: OrgPlaces = useOrgPlaces({ here, node, phone, query, among });
  const { tree, layout, open, fold, unfold, matches } = places;
  const view: OrgViewLive = useOrgView(stage, world, layout, area, (): View => firstView(layout, here, area, phone));
  const { to, now } = view;

  // Opened by a key or a press, the keyboard goes to where the person is.
  useEffect((): void => { if (hand?.held == null) stage.current?.querySelector<HTMLElement>(`[data-org-disc="${CSS.escape(here)}"]`)?.focus({ preventScroll: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as it opens
  }, []);

  const waiting: MutableRefObject<() => void> = useRef<() => void>(cancelled);
  const soon: (ms: number, run: () => void) => void = useCallback((ms: number, run: () => void): void => { waiting.current(); waiting.current = clock.after(ms, run); }, [clock]);
  useEffect((): (() => void) => (): void => waiting.current(), []);
  const onHover: (id: string | null) => void = useCallback((id: string | null): void => {
    if (id === null) soon(LEAVE_MS, (): void => setCard((c) => (c?.pinned === true ? c : null)));
    else soon(HOVER_MS, (): void => setCard((c) => (c?.pinned === true ? c : { id, pinned: false })));
  }, [soon]);
  const onFocus: (id: string) => void = useCallback((id: string): void => {
    setAt(id);
    const b: OrgBox | undefined = layout.boxes.get(id);
    if (b !== undefined) { const v: View = showing(now(), b, area); if (v !== now()) to(v, true); }
  }, [layout, area, now, to]);

  const bring: WindowAt | null = hand?.held ?? parked;
  const bringApp: WindowApp | null = bring === null ? null : appOf(bring);
  const refusedIn: (id: string) => boolean = useCallback((id: string): boolean => bringApp !== null && ports.mayRun(bringApp, id) === false, [bringApp, ports]);
  const enter: (id: string) => void = useCallback((id: string): void => {
    if (parked !== null) { if (refusedIn(id)) return; onPut(parked, id); } else onEnter(id);
    onClose();
  }, [parked, refusedIn, onPut, onEnter, onClose]);
  const cardId: MutableRefObject<string | null> = useRef<string | null>(null);
  cardId.current = card?.pinned === true ? card.id : null;
  // One press says what is there, a second goes in.
  const onPress: (id: string) => void = useCallback((id: string): void => { waiting.current(); if (cardId.current === id) enter(id); else setCard({ id, pinned: true }); }, [enter]);

  const drop: OrganisationProps['hand'] = hand;
  useEffect((): (() => void) | undefined => {
    if (drop === null) return undefined;
    const local = (x: number, y: number): string | null => { const r: DOMRect | undefined = stage.current?.getBoundingClientRect(); return r === undefined ? null : placeAt(layout, now(), x - r.left, y - r.top); };
    let on: string | null = null;
    drop.orgDrop.current = {
      over: (x: number, y: number): void => {
        const id: string | null = local(x, y);
        if (id === on) return;
        on = id;
        setTarget(id);
        if (id === null) waiting.current(); else soon(UNFOLD_MS, (): void => unfold(id));
      },
      drop: (window: WindowAt): void => {
        waiting.current();
        setTarget(null);
        if (on === null) return;
        if (refusedIn(on)) { say(`${entryFor(appOf(window) ?? { kind: 'files' }).name} may not run in ${tree.get(on)?.name ?? 'that place'}. It is back where it was.`); return; }
        onPut(window, on);
        onClose();
      },
      cancel: (): void => { waiting.current(); setTarget(null); onClose(); },
    };
    return (): void => { drop.orgDrop.current = null; };
  }, [drop, layout, now, soon, unfold, refusedIn, onPut, onClose, say, entryFor, appOf, tree]);

  const zoom = (by: number): void => to(zoomed(now(), by, area.w / 2, area.h / 2), true);
  const closeDesk: (id: string) => void = p.onCloseDesk;
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const inField: boolean = event.target === field.current;
    const place: OrgPlace | undefined = tree.get(at);
    const run = (what: () => void): void => { event.preventDefault(); event.stopPropagation(); what(); };
    const focus = (id: string): void => { setAt(id); stage.current?.querySelector<HTMLElement>(`[data-org-disc="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }); };
    if (event.key === 'Escape') { run((): void => { if (card !== null) setCard(null); else if (query !== '') setQuery(''); else onClose(); }); return; }
    if (inField) { if (isEnterCommit(event) && matches !== null) { const first: string | undefined = layout.order.find((id: string): boolean => matches.has(id)); if (first !== undefined) run((): void => focus(first)); } return; }
    if (event.key === '/') { run((): void => field.current?.focus()); return; }
    if (event.key === '+' || event.key === '=') { run((): void => zoom(ZOOM_STEP)); return; }
    if (event.key === '-') { run((): void => zoom(1 / ZOOM_STEP)); return; }
    if (event.key === '0') { run((): void => to(wholeView(layout, area), true)); return; }
    const onDisc: boolean = event.target instanceof Element && event.target.hasAttribute('data-org-disc');
    if (!onDisc || place === undefined) return;
    if (isEnterCommit(event)) { run((): void => enter(at)); return; }
    if (event.key === ' ') { run((): void => { if (place.children.length > 0 && place.depth > 0) fold(at); else setCard({ id: at, pinned: true }); }); return; }
    if ((event.key === 'x' || event.key === 'Delete') && mine.get(at) === 'open') { run((): void => closeDesk(at)); return; }
    if (event.key === 'i') { run((): void => setCard({ id: at, pinned: true })); return; }
    if (event.key === 'ArrowDown' && place.children.length > 0 && !open.has(at)) { run((): void => unfold(at)); return; }
    const next: string | null = placeByKey(event.key, place, places);
    if (next !== null) run((): void => focus(next));
  };

  const shown: OrgPlace | undefined = card === null ? undefined : tree.get(card.id);
  const there = (id: string): DeskThere => { const s: 'open' | 'saved' | undefined = mine.get(id); const desk: DeskState | undefined = deskIn(id)?.desk; return s === undefined || desk === undefined ? null : { kind: p.onPlaceDesk && id === here ? 'here' : s, words: thingsWords(desk),
    entries: [...desk.windows.map((w: DeskWindow): DeskEntry => entryFor(w.app)), ...cardsOf(desk).map((c: DeskCard): DeskEntry => entryFor({ kind: 'app', appId: c.appId, file: nameOfCard(c.key) }))] }; };
  const spot: { x: number; y: number } | null = shown === undefined || phone ? null : cardAt(layout, view.rest, shown.id, { w: CARD_W, h: tall }, area);
  const count = (s: 'open' | 'saved'): number => [...mine.values()].filter((v: string): boolean => v === s).length;
  const name: string = bringApp === null ? '' : entryFor(bringApp).name;
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the places in it are the controls; this hears their keys on the way up
    <div ref={stage} className="org" data-phone={phone} data-bringing={bring !== null} data-testid="org" onKeyDown={onKey}>
      <div ref={world} className="org-world" data-testid="org-world" role="group" aria-label="The organisation">
        <svg aria-hidden="true" className="org-lines" width={layout.w} height={layout.h}>{layout.lines.map((l: OrgLine): JSX.Element => <path key={l.to} d={l.d} />)}</svg>
        {layout.order.map((id: string): JSX.Element | null => {
          const place: OrgPlace | undefined = tree.get(id);
          const b: OrgBox | undefined = layout.boxes.get(id);
          if (place === undefined || b === undefined) return null;
          const s: 'open' | 'saved' | undefined = mine.get(id);
          return <OrgNode key={id} place={place} box={b} area={area} desk={s === undefined ? null : deskIn(id)?.desk ?? null} state={s === undefined ? null : p.onPlaceDesk && id === here ? 'here' : s} unfolded={open.has(id)} faded={matches !== null && !matches.has(id)}
            mark={bring !== null && refusedIn(id) ? 'refused' : target === id ? 'target' : null} closable={s === 'open'} first={id === at} onPress={onPress} onHover={onHover} onFocus={onFocus} onFold={fold} onClose={closeDesk} />;
        })}
      </div>
      <div className="org-head">
        <label className="org-search"><Search aria-hidden className="h-[16px] w-[16px]" /><input {...WRITING_ASSISTANT_OPT_OUT} ref={field} type="search" value={query} placeholder="Find a place" aria-label="Find a place" data-testid="org-search" onChange={(e): void => setQuery(e.target.value)} /></label>
        {(['open', 'saved'] as const).filter((s): boolean => count(s) > 0).map((s): JSX.Element => <button key={s} type="button" className="org-chip" aria-pressed={filter === s} onClick={(): void => setFilter(filter === s ? null : s)}>{s === 'open' ? 'Open by you' : 'Saved'} {count(s)}</button>)}
      </div>
      {bring !== null && <p className="org-bring" role="status" data-testid="org-bring">{target !== null && refusedIn(target) ? `${name} may not run in ${tree.get(target)?.name ?? ''}` : target !== null ? `Let go to put ${name} in ${tree.get(target)?.name ?? ''}` : parked !== null ? `Choose a place for ${name}: Enter puts it there, Esc leaves it` : `Take ${name} to a place`}</p>}
      {shown !== undefined && hand?.held == null && <OrgCard key={shown.id} place={shown} there={there(shown.id)} ports={ports} phone={phone} at={spot} bring={parked === null ? null : { name, refused: refusedIn(shown.id) }} onSize={setTall}
        onEnter={(): void => enter(shown.id)} onLeave={onClose} onClose={(): void => setCard(null)} onPointer={(inside: boolean): void => { if (inside) waiting.current(); else onHover(null); }} />}
      <div className="org-tools"><button type="button" className="org-tool" aria-label="Zoom out" onClick={(): void => zoom(1 / ZOOM_STEP)}><Minus aria-hidden className="h-[16px] w-[16px]" /></button>
        <button type="button" className="org-tool" aria-label="Zoom in" onClick={(): void => zoom(ZOOM_STEP)}><Plus aria-hidden className="h-[16px] w-[16px]" /></button>
        <button type="button" className="org-tool" aria-label="Show everything" onClick={(): void => to(wholeView(layout, area), true)} data-testid="org-whole"><Maximize aria-hidden className="h-[16px] w-[16px]" /></button></div>
      <button type="button" className="org-version" data-testid="org-version" onClick={(): void => { ports.openAbout(); onClose(); }}>{ports.version}</button>
    </div>
  );
}
