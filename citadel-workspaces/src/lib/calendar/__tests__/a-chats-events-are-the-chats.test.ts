/**
 * A Calendar added to a chat keeps the chat's events in the chat's own store (the install's shared
 * `storage.scope`), so everyone in the chat sees what the others put there; the member's private
 * events stay theirs. Over the real ports, gate, core and save path, with two members on one
 * in-memory store (tree-rig.ts) as the kernel would serve the chat's install to both.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PageNode } from '@/lib/citadel-apps/runtime/nodes-port';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import type { CalendarEngine } from '../engine/calendar-engine';
import { checkEvent, type EventCheck, type EventDraft } from '../event-draft';
import { saveEvent, type SaveOutcome } from '../event-save';
import { calendarReducer, initialCalendar, type CalendarAction, type CalendarState } from '../store';
import { useCalendarSources } from '../use-calendar-sources';
import { NY, realEngine } from './engine-rig';
import { member, TopicGroup, treeOf, type Member } from './tree-rig';

const engine: CalendarEngine = realEngine();
const draft: EventDraft = {
  title: 'Design review', notes: '', date: { y: 2024, m: 7, d: 15 }, allDay: false, start: '09:00', end: '10:00',
  location: { kind: 'in_app' }, visibility: 'public', destination: 'authored', down: false, upTo: null, reminders: [],
};

async function save(who: Member, id: string, patch: Partial<EventDraft>): Promise<void> {
  const checked: EventCheck = checkEvent({ ...draft, ...patch }, { id, place: 'chat', node: WORKSPACE_ROOT_ID, me: id.split('-')[0] as string, zone: NY, nowMs: 1n }, engine);
  if (!checked.ok) throw new Error([...checked.errors.values()].join('; '));
  const out: SaveOutcome = await saveEvent(who.ports, engine, checked, null, (): void => {});
  expect(out).toEqual({ kind: 'saved' });
}

async function chatOf(who: Member): Promise<CalendarState> {
  let state: CalendarState = initialCalendar('agenda', draft.date);
  const dispatch = (a: CalendarAction): void => { state = calendarReducer(state, a); };
  renderHook(() => useCalendarSources(who.ports, engine, WORKSPACE_ROOT_ID, 'chat', dispatch));
  await waitFor(() => expect(['chat', 'private'].every((s) => state.loads.get(s as 'chat')?.kind === 'ready')).toBe(true));
  return state;
}

describe("a chat's Calendar", () => {
  it("shows each member what the others put in the chat, and only their own private events", async () => {
    const values: Map<string, Uint8Array> = new Map();
    const group: TopicGroup = new TopicGroup();
    const tree: Record<string, PageNode> = treeOf({ [WORKSPACE_ROOT_ID]: null });
    const amy: Member = member('amy', values, tree, group);
    const bob: Member = member('bob', values, tree, group);
    await save(amy, 'amy-1', {});
    await save(amy, 'amy-2', { title: 'Dentist', visibility: 'private' });
    const seen: CalendarState = await chatOf(bob);
    expect([...seen.entries.values()].map((e) => (e.source === 'inherited' ? e.source : [e.source, e.event.title, e.event.author]))).toEqual([['chat', 'Design review', 'amy']]);
    expect(seen.loads.get('node')).toBeUndefined();
  });
});
