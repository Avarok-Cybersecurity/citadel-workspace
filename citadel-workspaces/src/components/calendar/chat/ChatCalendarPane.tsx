/**
 * The Calendar opened in a chat: the chat's own events, which everyone in the chat sees and adds
 * to, and the member's private ones, kept in the chat's install (its shared store, read and
 * written through `storage.scope`). It is the Calendar's home as a page shows it (CalendarHome),
 * opened on the chat: the guide adds an event to the chat (or just for the member), finds a time
 * with the chat's members, and the everything view lists every other calendar the member can see.
 * A chat has no page around it, so nothing is pulled in from pages above or below, and there are
 * no booking pages or polls here; those are a page's. Its own writes to the chat's store are heard
 * here as the kernel's notice would be (scope-echo.ts).
 */
import { useCallback, useMemo, useReducer, useState } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import type { OpenedFile } from '@/lib/citadel-apps/runtime/opened-files';
import type { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import { cancelEvent } from '@/lib/calendar/event-change';
import { checkEvent, type EventCheck, type EventDraft } from '@/lib/calendar/event-draft';
import { changeableBy } from '@/lib/calendar/event-edit';
import { saveEvent, type SaveOutcome } from '@/lib/calendar/event-save';
import type { CivilDateTime } from '@/lib/calendar/generated/CivilDateTime';
import type { GuidePrefs } from '@/lib/calendar/guide/guide-prefs';
import type { Chip } from '@/lib/calendar/placement';
import type { CalendarPorts } from '@/lib/calendar/ports';
import { withScopeEcho } from '@/lib/calendar/scope-echo';
import type { CalendarContext } from '@/lib/calendar/sources/calendar-sources';
import type { ChatReader } from '@/lib/calendar/sources/chat-reads';
import { calendarReducer, initialCalendar, type CalendarEntry, type CalendarState, type EventEntry } from '@/lib/calendar/store';
import { useCalendarSources } from '@/lib/calendar/use-calendar-sources';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { useLevelName } from '@/hooks/use-level-name';
import type { InstallScope } from 'citadel-workspace-client-ts';
import { CalendarHome } from '../CalendarHome';
import { EventDetails } from '../EventDetails';
import type { EventFacts } from '@/lib/calendar/event-facts';
import type { OpenedChip } from '@/lib/calendar/grid-actions';
import { OpenedIcs } from '../OpenedIcs';
import { useMinuteClock } from '../use-minute-clock';
import { chatLabel, useCalendarPlaces, type CalendarPlaces } from '../use-calendar-places';

/** Below this width the Calendar opens on Agenda, as a page's does. */
const NARROW_PX: number = 640;

export interface ChatCalendarPaneProps {
  readonly ports: CalendarPorts;
  readonly engine: CalendarEngine;
  /** In a narrow column: opens on Agenda whatever the window's width. */
  readonly narrow: boolean;
  readonly me: string;
  readonly chat: ChatPlace;
  readonly displayZone: string;
  /** The Calendar's installs that reach the member; null while not yet known. */
  readonly installs: readonly { scope: InstallScope }[] | null;
  readonly guidePrefs: GuidePrefs;
  readonly readChat: ChatReader | null;
}

const newId = (): string => crypto.randomUUID();

export function ChatCalendarPane({ ports: given, engine, narrow, me, chat, displayZone, installs, guidePrefs, readChat }: ChatCalendarPaneProps): JSX.Element {
  const { state: ws } = useWorkspace();
  const ports: CalendarPorts = useMemo(() => withScopeEcho(given), [given]);
  const now: CivilDateTime = useMinuteClock(engine, displayZone, ports.clock);
  const nowMs = (): bigint => BigInt(Math.floor(ports.clock.now()));
  const [state, dispatch] = useReducer(calendarReducer, undefined, (): CalendarState => initialCalendar(narrow || window.innerWidth < NARROW_PX ? 'agenda' : 'month', now.date));
  const [opened, setOpened] = useState<OpenedChip | null>(null);
  const [picked, setPicked] = useState<OpenedFile | null>(null);
  useCalendarSources(ports, engine, WORKSPACE_ROOT_ID, 'chat', dispatch);
  const here: CalendarContext = useMemo(() => ({ kind: 'chat', chat }), [chat]);
  const places: CalendarPlaces = useCalendarPlaces(installs, me, here, ws.nodes, useLevelName()(WORKSPACE_ROOT_ID));
  const people: readonly string[] = chat.kind === 'peer_chat' ? [chat.peer] : chat.members.filter((m: string) => m !== me);
  const nodeName: (id: string) => string = useCallback((id: string): string => places.tree[id]?.name ?? 'a page you cannot see', [places.tree]);

  const saveDraft = async (draft: EventDraft, invite: readonly string[]): Promise<string | null> => {
    const checked: EventCheck = checkEvent(draft, { id: newId(), place: 'chat', node: WORKSPACE_ROOT_ID, me, zone: displayZone, nowMs: nowMs() }, engine);
    if (!checked.ok) return [...checked.errors.values()].join(' ');
    const out: SaveOutcome = await saveEvent(ports, engine, { ...checked, event: { ...checked.event, invitees: invite.map((username: string) => ({ member: { username } })) } }, null, (): void => {});
    return out.kind === 'refused' ? `It was not saved: ${out.reason}.` : null;
  };

  const openEntry: CalendarEntry | undefined = opened === null ? undefined : state.entries.get(opened.chip.entryKey);
  const changeable: EventEntry | null = openEntry !== undefined && openEntry.source !== 'inherited' && changeableBy(openEntry, me, false) ? openEntry : null;

  return (
    <div className="flex min-w-0 flex-col gap-3 p-[16px]" data-testid="chat-calendar-pane">
      <CalendarHome ports={ports} engine={engine} state={state} dispatch={dispatch} me={me} displayZone={displayZone} now={now}
        node={{ id: WORKSPACE_ROOT_ID, name: chatLabel(chat), zone: null }} nodeName={nodeName}
        sources={places.sources} context={places.context} readChat={readChat} people={people} guidePrefs={guidePrefs}
        onOpenChip={(chip: Chip, anchor: HTMLElement): void => setOpened({ chip, anchor })} onCreate={null} saveDraft={saveDraft} openFile={setPicked}
        opened={opened} onCloseDetails={(): void => setOpened(null)}
        details={(chip: Chip, facts: EventFacts): JSX.Element => <EventDetails chip={chip} facts={facts} displayZone={displayZone} nodeName={nodeName} onClose={(): void => setOpened(null)} onCancelBooking={null} onReschedule={null} onEdit={null}
          onCancelEvent={changeable === null ? null : (reason: string | null): Promise<string | null> => cancelEvent(ports, engine, changeable, me, reason, nowMs(), nodeName)} />} />
      {picked !== null && <OpenedIcs file={picked} ports={ports} engine={engine} displayZone={displayZone} nodeId={WORKSPACE_ROOT_ID} me={me} onDone={(): void => setPicked(null)} />}
    </div>
  );
}
