/**
 * The Calendar as a member first meets it: the guide ("What would you like to do?") at the top,
 * what is being shown and the switch to everything, and the calendar itself, always in view below.
 * It opens on the place it was opened from; the everything view adds every calendar the member can
 * see (sources/), each in its own colour and each able to be hidden. What the guide finishes it
 * does through the pane's own paths: an event is saved as the editor saves one, a file is reviewed
 * as an opened file is.
 */
import { useCallback, useMemo, useState } from 'react';
import type { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import { formatDayPlain, formatMinute } from '@/lib/calendar/format';
import type { CivilDate } from '@/lib/calendar/generated/CivilDate';
import type { CivilDateTime } from '@/lib/calendar/generated/CivilDateTime';
import { dateKey } from '@/lib/calendar/grid-keyboard';
import type { EventDraft } from '@/lib/calendar/event-draft';
import type { GuidePrefs } from '@/lib/calendar/guide/guide-prefs';
import type { GuideWorld } from '@/lib/calendar/guide/guide-flow';
import { place, type Chip } from '@/lib/calendar/placement';
import type { CalendarPorts } from '@/lib/calendar/ports';
import type { CalendarAction, CalendarState } from '@/lib/calendar/store';
import { aggregate, shownSources, splitContextRead, type Aggregate, type SourceRead, type ViewMode } from '@/lib/calendar/sources/aggregate';
import type { CalendarSource, Tint } from '@/lib/calendar/sources/calendar-sources';
import { useEverything, type SourceLoad } from '@/lib/calendar/sources/use-everything';
import type { ChatReader } from '@/lib/calendar/sources/chat-reads';
import type { OpenedFile } from '@/lib/citadel-apps/runtime/opened-files';
import { CalendarTab } from './CalendarTab';
import { ShowingBar } from './ShowingBar';
import { GuideRow } from './guide/GuideRow';
import { GuideSlides } from './guide/GuideSlides';
import type { GuideActions, GuideData } from './guide/guide-types';
import { useGuide, type Guide } from './guide/use-guide';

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
  /** The open event's details, drawn above the calendar; null when none is open. */
  readonly details: JSX.Element | null;
  readonly onOpenChip: (chip: Chip) => void;
  readonly onCreate: ((date: CivilDate) => void) | null;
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
  // A source read before an install changed and no longer listed is not shown: it has no colour, and no switch.
  const reads: SourceRead[] = useMemo(() => [
    ...splitContextRead(context.id, context.nodeId, state.entries.values()),
    ...[...loads].flatMap(([sourceId, load]: [string, SourceLoad]): SourceRead[] => (load.kind === 'ready' && tints.has(sourceId) ? [{ sourceId, entries: load.entries }] : [])),
  ], [context.id, context.nodeId, state.entries, loads, tints]);
  const shown: Aggregate = useMemo(() => aggregate(reads, shownSources(mode, context.id, on)), [reads, mode, context.id, on]);
  const everything: Aggregate = useMemo(() => aggregate(reads, new Set(sources.map((s: CalendarSource) => s.id))), [reads, sources]);
  const tintOf: (entryKey: string) => Tint = useCallback((entryKey: string): Tint => {
    const tint: Tint | undefined = tints.get(shown.sourceOf.get(entryKey) ?? '');
    if (tint !== undefined) return tint;
    console.warn(`[calendar] ${entryKey} came from no source the calendar lists; it is shown in the context's colour`);
    return context.tint;
  }, [tints, shown, context.tint]);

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
        : guide.minimised !== null && <GuideRow minimised={guide.minimised} onMinimise={guide.minimise} onStart={guide.begin} said={guide.said} />}
      <ShowingBar mode={mode} context={context} sources={sources} on={on} loads={loads} onMode={setMode} onToggle={toggle} />
      {props.details}
      <CalendarTab
        state={state} entries={shown.entries} tintOf={tintOf} dispatch={dispatch} engine={engine} viewer={me} displayZone={displayZone}
        node={props.node} nodeName={props.nodeName} now={now} onOpenChip={props.onOpenChip} onCreate={props.onCreate}
      />
    </div>
  );
}
