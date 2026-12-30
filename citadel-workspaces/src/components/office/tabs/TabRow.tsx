/**
 * The row of a node pane's tabs: Page, Chat when the node has it, its app tabs in stored order,
 * then the controls that are not tabs (the tab menu and "+"), and whatever the pane puts at the
 * end (the call controls).
 *
 * With more tabs than fit, the row scrolls sideways with snap points and a fade at whichever
 * edge hides more; no tab is folded into a menu, so none disappears on a narrow screen. Every
 * target is at least 44px, in px rather than rem (the root font is 14px, so `h-11` is 38.5px).
 * The menu and "+" follow the last tab, outside the scrolling list, so they stay in reach however far it scrolls.
 *
 * An app tab can be closed, which hides it for this person only: Delete on the focused tab, the
 * "×" beside it from md up, or a row of the tab menu at any width. The "×" stands beside the tab,
 * not in it (a control inside a tab cannot be reached or named), and is the pointer's shortcut
 * for what the key and the menu do, so it takes no tab stop of its own and is not announced.
 * A person's Desktop tab closes the same three ways. "+" opens it: the launcher, for everyone.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Blocks, CalendarDays, FileText, MessageSquare, Plus, X, type LucideIcon } from 'lucide-react';
import { Monitor } from '@/components/desktop/desktop-icons';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { NodeTab } from '@/lib/node-tabs/tab-list';
import { canHide, type AppTab } from '@/lib/node-tabs/hidden-tabs';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import type { AppTabName } from './use-app-tab-names';
import { useTabRowWidth } from './use-tab-row-width';

/** The whole 44px is the target; what is drawn in it is TAB_PILL. */
const TAB_TRIGGER: string =
  'group/tab h-[44px] min-w-[72px] snap-start rounded-none bg-transparent p-0 text-muted-foreground shadow-none hover:text-foreground focus-visible:ring-0 focus-visible:ring-offset-0 data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none';
/** A soft filled pill on the selected tab; the weight tells it apart without the fill. */
const TAB_PILL: string =
  'flex h-[32px] w-full items-center justify-center gap-[7px] rounded-[9px] px-[11px] text-sm font-medium transition-colors max-md:h-[40px] group-hover/tab:bg-foreground/5 group-focus-visible/tab:ring-2 group-focus-visible/tab:ring-ring group-data-[state=active]/tab:bg-foreground/10 group-data-[state=active]/tab:font-semibold';

/** Beside its tab, the full height of the row; the mark in it lights up under the pointer. */
const TAB_CLOSE: string =
  'group/close hidden h-[44px] w-[44px] shrink-0 items-center justify-center text-muted-foreground hover:text-foreground md:flex';
const TAB_CLOSE_MARK: string = 'flex h-[22px] w-[22px] items-center justify-center rounded-full transition-colors group-hover/close:bg-foreground/10';

interface TabRowProps {
  tabs: readonly NodeTab[];
  names: ReadonlyMap<string, AppTabName>;
  /** Hides an app tab for this person (use-tab-actions.tsx). */
  onHide: (tab: AppTab) => void;
  /** The tab menu, when this person may change something about the tabs. */
  menu: ReactNode;
  /** Closes this person's Desktop tab. */
  onCloseDesktop: () => void;
  /** Opens this person's Desktop tab, where apps are opened from; absent where the pane has none. */
  onAdd: (() => void) | null;
  /** The full-screen button for the open tab's pane (shared/FullscreenPane.tsx); null for a tab that has none. */
  fullscreen: ReactNode;
  trailing: ReactNode;
  /** Standing in the office header's row (NodeTabs): the header's border and padding are its own. */
  inHeader: boolean;
  /** Told the row's width with every tab in sight, wherever it stands (use-tab-row-width.ts). */
  onWidth: (widthPx: number) => void;
}

type Edges = { start: boolean; end: boolean };

/** Which edges of the scroller hide tabs, kept current as it scrolls and resizes. */
function useHiddenEdges(scroller: React.RefObject<HTMLDivElement>): Edges {
  const [edges, setEdges] = useState<Edges>({ start: false, end: false });
  useEffect(() => {
    const el: HTMLDivElement | null = scroller.current;
    if (el === null) return undefined;
    const measure = (): void => {
      const next: Edges = { start: el.scrollLeft > 1, end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 };
      setEdges((prev: Edges) => (prev.start === next.start && prev.end === next.end ? prev : next));
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const observer: ResizeObserver | null = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return (): void => { el.removeEventListener('scroll', measure); observer?.disconnect(); };
  }, [scroller]);
  return edges;
}

function fade(edges: Edges): string | undefined {
  if (!edges.start && !edges.end) return undefined;
  const from: string = edges.start ? 'transparent 0, #000 24px' : '#000 0';
  const to: string = edges.end ? '#000 calc(100% - 24px), transparent 100%' : '#000 100%';
  return `linear-gradient(to right, ${from}, ${to})`;
}

function iconOf(tab: NodeTab): LucideIcon {
  if (tab.kind === 'content') return FileText;
  if (tab.kind === 'chat') return MessageSquare;
  if (tab.kind === 'desktop') return Monitor;
  return tab.appId === CALENDAR_APP_ID ? CalendarDays : Blocks;
}

function labelOf(tab: NodeTab, names: ReadonlyMap<string, AppTabName>): string {
  if (tab.kind === 'content') return 'Page';
  if (tab.kind === 'chat') return 'Chat';
  if (tab.kind === 'desktop') return 'Desktop';
  return names.get(tab.appId)?.label ?? tab.appId;
}

function TabLabel({ tab, names }: { tab: NodeTab; names: ReadonlyMap<string, AppTabName> }): JSX.Element {
  const Icon: LucideIcon = iconOf(tab);
  return <span className={TAB_PILL} data-testid="node-tab-pill"><Icon aria-hidden className="h-[16px] w-[16px] shrink-0" />{labelOf(tab, names)}</span>;
}

const OWN_ROW: string = 'flex-shrink-0 border-b border-border bg-card px-[6px] md:px-[12px]';
const IN_HEADER: string = 'flex-1';

/** What closing a tab does and is called; null for a tab that stays (Page, Chat). */
function closeOf(tab: NodeTab, names: ReadonlyMap<string, AppTabName>, onHide: (tab: AppTab) => void, onCloseDesktop: () => void): { title: string; run: () => void } | null {
  if (canHide(tab)) return { title: `Hide the ${labelOf(tab, names)} tab for me`, run: (): void => onHide(tab) };
  return tab.kind === 'desktop' ? { title: 'Close the Desktop tab', run: onCloseDesktop } : null;
}

export function TabRow({ tabs, names, onHide, onCloseDesktop, menu, onAdd, fullscreen, trailing, inHeader, onWidth }: TabRowProps): JSX.Element {
  const row: React.RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const scroller: React.RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  useTabRowWidth(row, scroller, onWidth);
  const edges: Edges = useHiddenEdges(scroller);
  const mask: string | undefined = fade(edges);
  return (
    <div ref={row} className={`flex min-w-0 items-stretch gap-[2px] ${inHeader ? IN_HEADER : OWN_ROW}`} data-surface={inHeader ? undefined : 'over'} data-testid="node-tab-row" data-in-header={inHeader} data-while-typing={inHeader ? undefined : 'away'}>
      <div
        ref={scroller}
        className="min-w-0 shrink snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={mask === undefined ? undefined : { maskImage: mask, WebkitMaskImage: mask }}
        data-testid="node-tab-scroller"
      >
        <TabsList aria-label="Page tabs" className="h-auto justify-start gap-[2px] rounded-none bg-transparent p-0">
          {tabs.map((tab: NodeTab): JSX.Element => { const close: { title: string; run: () => void } | null = closeOf(tab, names, onHide, onCloseDesktop); return (close === null ? (
            <TabsTrigger key={tab.key} value={tab.key} className={TAB_TRIGGER} data-testid={`node-tab-${tab.key}`}>
              <TabLabel tab={tab} names={names} />
            </TabsTrigger>
          ) : (
            <span key={tab.key} role="presentation" className="flex snap-start items-center">
              <TabsTrigger
                value={tab.key}
                className={TAB_TRIGGER}
                data-testid={`node-tab-${tab.key}`}
                aria-keyshortcuts="Delete"
                onKeyDown={(event: KeyboardEvent<HTMLButtonElement>): void => { if (event.key === 'Delete') { event.preventDefault(); close.run(); } }}
              >
                <TabLabel tab={tab} names={names} />
              </TabsTrigger>
              <button type="button" tabIndex={-1} aria-hidden="true" title={close.title} onClick={close.run} className={TAB_CLOSE} data-testid={`node-tab-hide-${tab.key}`}>
                <span className={TAB_CLOSE_MARK}><X className="h-[14px] w-[14px]" /></span>
              </button>
            </span>
          )); })}
        </TabsList>
      </div>
      {menu}
      {onAdd !== null && (
        <button
          type="button"
          onClick={onAdd}
          aria-label="Open apps"
          title="Open apps"
          data-testid="node-tab-add"
          className="flex h-[44px] w-[44px] flex-shrink-0 items-center justify-center self-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus aria-hidden className="h-[18px] w-[18px]" />
        </button>
      )}
      {fullscreen}
      {trailing !== null && <div className="ml-auto flex shrink-0 items-center">{trailing}</div>}
    </div>
  );
}
