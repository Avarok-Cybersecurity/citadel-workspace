/**
 * The titles along the bar, as one menu bar: one stop for Tab, Left and Right walk them (across the
 * notch), Down or Enter opens one, and with one open pointing at another or walking on opens that
 * in its place. F10, or Alt pressed and let go, brings the keyboard here; Alt with a title's first
 * letter opens it.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { APPLE } from '@/lib/apple-keys';
import type { BarDo, BarMenu } from '@/lib/desktop/bar/bar-menus';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { lookRoot, useLook } from '../../look-context';
import { BAR_MENU, BarRows } from './BarRows';

export interface BarTitle {
  readonly menu: BarMenu;
  readonly kind: 'chip' | 'menu' | 'more';
  /** Said in the title: the chip may say the window's name where its menu is the app's. */
  readonly text: string;
  readonly plate: ReactNode;
  /** The most it may take; null for a title that is never shortened. */
  readonly widest: number | null;
  /** More is inside it than its own rows. */
  readonly folds: boolean;
}
interface BarTitlesProps { left: readonly BarTitle[]; right: readonly BarTitle[]; onDo: (what: BarDo) => void; /** A menu was opened: what it says is read anew. */ onOpened: () => void }

/** Alt with a letter writes a sign on a Mac, so what is in a window keeps it there. */
const typing = (target: EventTarget | null): boolean => target instanceof HTMLElement && (target.isContentEditable || target.closest(APPLE ? 'input, textarea, select, .desk-window' : 'input, textarea, select') !== null);

export function BarTitles({ left, right, onDo, onOpened }: BarTitlesProps): JSX.Element {
  const look: ReturnType<typeof useLook> = useLook();
  const all: readonly BarTitle[] = [...left, ...right];
  const [openId, setOpenId] = useState<string | null>(null);
  const [at, setAt] = useState<string>('');
  const [lettered, setLettered] = useState<boolean>(false);
  const titles: MutableRefObject<Map<string, HTMLButtonElement>> = useRef<Map<string, HTMLButtonElement>>(new Map());
  const stop: string = all.some((t: BarTitle): boolean => t.menu.id === at) ? at : all[0]?.menu.id ?? '';
  const open: string | null = all.some((t: BarTitle): boolean => t.menu.id === openId) ? openId : null;
  const openNow: MutableRefObject<string | null> = useRef<string | null>(open);
  openNow.current = open;
  const show = (id: string): void => { setAt(id); setOpenId(id); onOpened(); };
  const walk = (from: string, to: number | 'first' | 'last', opens: boolean): void => {
    const i: number = all.findIndex((t: BarTitle): boolean => t.menu.id === from);
    const next: BarTitle = all[to === 'first' ? 0 : to === 'last' ? all.length - 1 : (i + to + all.length) % all.length];
    setAt(next.menu.id);
    if (opens) show(next.menu.id); else titles.current.get(next.menu.id)?.focus();
  };

  const live: MutableRefObject<{ readonly all: readonly BarTitle[]; readonly stop: string; readonly show: (id: string) => void }> = useRef({ all, stop, show });
  live.current = { all, stop, show };
  useEffect((): (() => void) => {
    let alone: boolean = false;
    const toBar = (): void => { setLettered(true); titles.current.get(live.current.stop)?.focus(); };
    const down = (event: globalThis.KeyboardEvent): void => {
      alone = event.key === 'Alt' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (event.defaultPrevented) return;
      if (event.key === 'F10' && !event.shiftKey) { event.preventDefault(); toBar(); return; }
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !/^Key[A-Z]$/.test(event.code) || typing(event.target)) return;
      const named: BarTitle | undefined = live.current.all.find((t: BarTitle): boolean => t.kind === 'menu' && t.text.toUpperCase().startsWith(event.code.slice(3)));
      if (named !== undefined) { event.preventDefault(); live.current.show(named.menu.id); }
    };
    const up = (event: globalThis.KeyboardEvent): void => { if (event.key === 'Alt' && alone && !event.defaultPrevented) { event.preventDefault(); toBar(); } alone = false; };
    const spoiled = (): void => { alone = false; };
    document.addEventListener('keydown', down);
    document.addEventListener('keyup', up);
    document.addEventListener('pointerdown', spoiled, true);
    window.addEventListener('blur', spoiled);
    return (): void => { document.removeEventListener('keydown', down); document.removeEventListener('keyup', up); document.removeEventListener('pointerdown', spoiled, true); window.removeEventListener('blur', spoiled); };
  }, []);

  const onTitleKey = (id: string) => (event: KeyboardEvent): void => {
    const to: number | 'first' | 'last' | undefined = ({ ArrowLeft: -1, ArrowRight: 1, Home: 'first', End: 'last' } as Record<string, number | 'first' | 'last'>)[event.key];
    if (to === undefined) return;
    event.preventDefault();
    walk(id, to, open !== null);
  };
  // Left and Right inside a menu go to the next title, unless the row under them opens a menu of its own; one inside that is its own.
  const onMenuKey = (id: string) => (event: KeyboardEvent<HTMLElement>): void => {
    const on: HTMLElement = event.target as HTMLElement;
    if (!event.currentTarget.contains(on) || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    if (event.key === 'ArrowRight' && on.getAttribute('aria-haspopup') === 'menu') return;
    event.preventDefault();
    walk(id, event.key === 'ArrowLeft' ? -1 : 1, true);
  };

  const title = ({ menu, kind, text, plate, widest, folds }: BarTitle): JSX.Element => (
    <DropdownMenu key={menu.id} modal={false} open={open === menu.id} onOpenChange={(to: boolean): void => { if (to) show(menu.id); else setOpenId((now: string | null): string | null => (now === menu.id ? null : now)); }}>
      <DropdownMenuTrigger asChild>
        <button ref={(el: HTMLButtonElement | null): void => { if (el === null) titles.current.delete(menu.id); else titles.current.set(menu.id, el); }} type="button" role="menuitem" className="desk-bar-title" data-kind={kind} tabIndex={menu.id === stop ? 0 : -1}
          title={kind === 'chip' ? text : undefined} style={widest === null ? undefined : { maxWidth: `${widest}px` }} onFocus={(): void => setAt(menu.id)} onBlur={(): void => setLettered(false)} onKeyDown={onTitleKey(menu.id)}
          onPointerEnter={(event): void => { if (event.pointerType !== 'touch' && openNow.current !== null && openNow.current !== menu.id) show(menu.id); }} data-testid={`desk-bar-title-${menu.id}`}>
          <span>{plate}<b>{lettered && kind === 'menu' ? <><u>{text[0]}</u>{text.slice(1)}</> : text}</b>{folds && <ChevronDown aria-hidden className="h-[14px] w-[14px] flex-none" />}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent {...lookRoot(look)} align="start" sideOffset={5} collisionPadding={8} className={BAR_MENU} onKeyDown={onMenuKey(menu.id)} data-testid={`desk-bar-menu-${menu.id}`}
        onCloseAutoFocus={(event: Event): void => { if (openNow.current !== null) event.preventDefault(); }}>
        <BarRows rows={menu.rows} onDo={onDo} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <div role="menubar" aria-label="Menus" className="contents" data-testid="desk-menubar">
      <div role="none" className="desk-bar-side" data-side="left">{left.map(title)}</div>
      <div role="none" className="desk-bar-side" data-side="window">{right.map(title)}</div>
    </div>
  );
}
