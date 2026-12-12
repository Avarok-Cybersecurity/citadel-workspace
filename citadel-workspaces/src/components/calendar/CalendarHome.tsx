/**
 * The Calendar as a member meets it: the calendar itself, with what is being shown and the switch to
 * everything in its toolbar. The guide ("What would you like to do?") stands above it only while it
 * holds nothing (guide-row.ts); at any time its tasks start from the New button's menu.
 * It opens on the place it was opened from; the everything view adds every calendar the member can
 * see (sources/), each in its own colour and each able to be hidden. What the guide finishes it
 * does through the pane's own paths: an event is saved as the editor saves one, a file is reviewed
 * as an opened file is.
 */
import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import type { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import { formatDayPlain, formatMinute } from '@/lib/calendar/format';
import type { CivilDate } from '@/lib/calendar/generated/CivilDate';
import type { CivilDateTime } from '@/lib/calendar/generated/CivilDateTime';
import { dateKey } from '@/lib/calendar/grid-keyboard';
import type { EventDraft } from '@/lib/calendar/event-draft';
import type { GuidePrefs } from '@/lib/calendar/guide/guide-prefs';
import type { GuideWorld } from '@/lib/calendar/guide/guide-flow';
import { place, type Chip } from '@/lib/calendar/placement';
import { eventFacts, type EventFacts } from '@/lib/calendar/event-facts';
import type { CalendarPorts } from '@/lib/calendar/ports';
import type { CalendarAction, CalendarState } from '@/lib/calendar/store';
import { aggregate, shownSources, splitContextRead, type Aggregate, type SourceRead, type ViewMode } from '@/lib/calendar/sources/aggregate';
import type { CalendarSource, Tint } from '@/lib/calendar/sources/calendar-sources';
import { useEverything, type SourceLoad } from '@/lib/calendar/sources/use-everything';
import { listedReads, tintOfEntry } from '@/lib/calendar/sources/listed-reads';
import type { ChatReader } from '@/lib/calendar/sources/chat-reads';
import type { OpenedFile } from '@/lib/citadel-apps/runtime/opened-files';
import { CalendarTab } from './CalendarTab';
import { ShowingSources, ShowingSwitch } from './ShowingBar';
import { showsGuideRow } from '@/lib/calendar/guide/guide-row';
import { GuideRow } from './guide/GuideRow';
import { GuideSlides } from './guide/GuideSlides';
import type { GuideActions, GuideData } from './guide/guide-types';
import { useGuide, type Guide } from './guide/use-guide';
import type { OpenChip, CreateAt, OpenedChip } from '@/lib/calendar/grid-actions';
import { LoadingNote } from './LoadingNote';

const EventPopover: React.LazyExoticComponent<typeof import('./EventPopover').default> = lazy(() => import('./EventPopover'));

export interface CalendarHomeProps {
  readonly ports: CalendarPorts;
  readonly engine: CalendarEngine;
  readonly state: CalendarState;
  readonly dispatch: (action: CalendarAction) => void;
  readonly me: string;
  readonly displayZone: string;
  readonly now: CivilDateTime;
  readonly node: { id: string; name: string; zone: string | null };
  readonly nodeName: (id: string) => string;
  /** Every calendar the member can see, memoised; `context` is the one the Calendar opened on. */
  readonly sources: readonly CalendarSource[];
  readonly context: CalendarSource;
  /** Reads a chat's events for the everything view; null where chats cannot be read from here. */
  readonly readChat: ChatReader | null;
  readonly people: readonly string[];
  readonly guidePrefs: GuidePrefs;
  /** The event opened from its chip, whose details show in a popover beside it; null when none is. */
  readonly opened: OpenedChip | null;
  /** The opened event's details, given what its entry says beyond the chip. */
  readonly details: (chip: Chip, facts: EventFacts) => JSX.Element;
  readonly onCloseDetails: () => void;
  readonly onOpenChip: OpenChip;
  readonly onCreate: CreateAt | null;
  /** Saves a draft as the editor does; resolves null once saved, else why not. */
  readonly saveDraft: (draft: EventDraft, invite: readonly string[]) => Promise<string | null>;
  readonly openFile: (file: OpenedFile) => void;
}

export function CalendarHome(props: CalendarHomeProps): JSX.Element {
  const { ports, engine, state, dispatch, me, displayZone, now, sources, context } = props;
  const [mode, setMode] = useState<ViewMode>('context');
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(sources.map((s: CalendarSource) => s.id)));
  const loads: ReadonlyMap<string, SourceLoad> = useEverything(ports, engine, sources, context.id, mode === 'everything', props.readChat);
  const tints: ReadonlyMap<string, Tint> = useMemo(() => new Map(sources.map((s: CalendarSource) => [s.id, s.tint])), [sources]);
  const reads: SourceRead[] = useMemo(() => listedReads(splitContextRead(context.id, context.nodeId, state.entries.values()), loads, tints), [context.id, context.nodeId, state.entries, loads, tints]);
  const shown: Aggregate = useMemo(() => aggregate(reads, shownSources(mode, context.id, on)), [reads, mode, context.id, on]);
  const everything: Aggregate = useMemo(() => aggregate(reads, new Set(sources.map((s: CalendarSource) => s.id))), [reads, sources]);
  const tintOf: (entryKey: string) => Tint = useCallback((entryKey: string): Tint => tintOfEntry(tints, shown.sourceOf, entryKey, context.tint), [tints, shown, context.tint]);

  const world: GuideWorld = useMemo(() => ({ shared: context.kind !== 'mine' }), [context.kind]);
  const guide: Guide = useGuide(props.guidePrefs, world);
  const showSources = (next: ViewMode, ids: readonly string[] | null): void => {
    setMode(next);
    if (ids !== null) setOn(new Set(ids));
  };
  const data: GuideData = {
    today: now.date, nowMinute: now.minute, shared: world.shared, placeName: context.label, placeIsChat: context.kind === 'group_chat' || context.kind === 'peer_chat', people: props.people, sources, math: engine, week: (d: CivilDate) => engine.weekOf(d),
    chipsOn: (date: CivilDate): readonly Chip[] => place(everything.entries.values(), [date], displayZone, me, engine).days.get(dateKey(date)) ?? [],
    dayWords: formatDayPlain, clockWords: formatMinute,
  };
  const actions: GuideActions = {
    addEvent: props.saveDraft,
    showWeek: (focus: CivilDate): void => { dispatch({ type: 'focus', date: focus }); dispatch({ type: 'view', view: 'week' }); },
    openFile: props.openFile,
    showSources,
  };
  const toggle = (id: string): void => setOn((held: ReadonlySet<string>) => {
    const next: Set<string> = new Set(held);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <div className="flex min-w-0 flex-col gap-[14px]" data-testid="calendar-home">
      {guide.state !== null
        ? <GuideSlides state={guide.state} world={world} data={data} actions={actions} onAnswer={guide.reply} onBack={(): void => guide.back()} onClose={guide.close} onDone={guide.done} />
        : guide.minimised !== null && showsGuideRow(state)
          ? <GuideRow minimised={guide.minimised} onMinimise={guide.minimise} onStart={guide.begin} said={guide.said} />
          // What the last finished task did, said once, where the row that said it has stepped back.
          : guide.said !== null && <p role="status" className="text-base text-foreground" data-testid="calendar-guide-done">{guide.said}</p>}
      {props.opened !== null && (
        <Suspense fallback={<LoadingNote text="Opening the event…" at={props.opened.anchor.getBoundingClientRect()} />}>
          <EventPopover key={props.opened.chip.id} anchor={props.opened.anchor} onClose={props.onCloseDetails}>
            {props.details(props.opened.chip, eventFacts(shown.entries.get(props.opened.chip.entryKey)))}
          </EventPopover>
        </Suspense>
      )}
      <CalendarTab
        state={state} entries={shown.entries} tintOf={tintOf} dispatch={dispatch} engine={engine} viewer={me} displayZone={displayZone}
        node={props.node} nodeName={props.nodeName} now={now} onOpenChip={props.onOpenChip} onCreate={props.onCreate}
        onGuide={guide.begin} showing={<ShowingSwitch mode={mode} context={context} onMode={setMode} />}
        sources={mode === 'everything' ? <ShowingSources sources={sources} on={on} loads={loads} onToggle={toggle} /> : null}
      />
    </div>
  );
}
