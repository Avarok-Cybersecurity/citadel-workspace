/**
 * Home's catch-up strip is built from what the app already holds: each conversation's unread count
 * and today's events. Nothing waiting is no strip at all, and a setup step is offered only to
 * someone who can do it, in the state the workspace is really in.
 */
import { describe, expect, it } from 'vitest';
import { catchUpItems, type CatchUpItem, type TodayEvent, type UnreadChat, type UnreadGroup } from '../catch-up';
import { setupSteps, setupProgress, type SetupStep } from '../setup-steps';

const chat = (cid: bigint, name: string, unread: number, at: number): UnreadChat => ({ cid, peerUsername: name.toLowerCase(), name, unreadCount: unread, lastMessageTime: at });
const group = (id: string, name: string, unread: number, at: number): UnreadGroup => ({ id, name, unreadCount: unread, lastMessageTime: at });
const event = (title: string | null, startMs: bigint | null, nodeId: string, cancelled: boolean = false): TodayEvent => ({ id: `${title}-${nodeId}`, title, startMs, time: startMs === null ? 'All day' : `${startMs}:00`, nodeId, cancelled });

describe('the catch-up strip', () => {
  it('is empty when nothing is unread and nothing is on today', () => {
    expect(catchUpItems({ chats: [chat(7n, 'Teo', 0, 5)], groups: [group('g', 'Design sync', 0, 9)], events: [] })).toEqual([]);
  });

  it('lists unread conversations newest first, then today in time order', () => {
    const items: CatchUpItem[] = catchUpItems({
      chats: [chat(7n, 'Teo Vance', 1, 50), chat(8n, 'Ines', 0, 99)],
      groups: [group('g', 'Design sync', 2, 80)],
      events: [event('Design critique', 16n, 'design'), event('Offsite', null, 'ops'), event('Importer capacity check', 14n, 'rel')],
    });
    expect(items.map((i: CatchUpItem) => `${i.lead}|${i.rest}`)).toEqual([
      '2 new|in Design sync', '1 new|from Teo Vance', 'All day|Offsite', '14:00|Importer capacity check', '16:00|Design critique',
    ]);
  });

  it('keeps a CID a bigint and says where each item opens', () => {
    const [person, grouped, today]: CatchUpItem[] = catchUpItems({ chats: [chat(18446744073709551615n, 'Teo', 3, 2)], groups: [group('g', 'Design', 1, 1)], events: [event('Standup', 9n, 'rel')] });
    expect(person.target).toEqual({ kind: 'person', cid: 18446744073709551615n, username: 'teo' });
    expect(grouped.target).toEqual({ kind: 'group', id: 'g' });
    expect(today.target).toEqual({ kind: 'calendar', nodeId: 'rel' });
  });

  it('writes a large backlog the way the sidebar does, and leaves out what was cancelled or is only "busy"', () => {
    const items: CatchUpItem[] = catchUpItems({ chats: [chat(7n, 'Teo', 150, 1)], groups: [], events: [event('Gone', 9n, 'rel', true), event(null, 10n, 'rel')] });
    expect(items.map((i: CatchUpItem) => i.lead)).toEqual(['99+ new']);
  });
});

describe('the setup list', () => {
  const blank: { workspaceName: string; spaces: number; members: number; rosterKnown: boolean; homeWritten: boolean; levelName: string; can: { createSpace: boolean; invite: boolean; writeHome: boolean; }; } = { workspaceName: 'Tidewater Labs', spaces: 0, members: 1, rosterKnown: true, homeWritten: false, levelName: 'space', can: { createSpace: true, invite: true, writeHome: true } };

  it('reflects the workspace as it is', () => {
    const steps: SetupStep[] = setupSteps({ ...blank, spaces: 2 });
    expect(steps.map((s: SetupStep) => [s.id, s.done])).toEqual([['name', true], ['space', true], ['invite', false], ['home', false]]);
    expect(setupProgress(steps)).toEqual({ done: 2, of: 4 });
    expect(steps[0].detail).toBe('Tidewater Labs');
  });

  it('offers only the steps this person can do', () => {
    const steps: SetupStep[] = setupSteps({ ...blank, can: { createSpace: false, invite: true, writeHome: false } });
    expect(steps.map((s: SetupStep) => s.id)).toEqual(['name', 'invite']);
  });

  it('is nothing for someone who can do none of it, and nothing once it is done', () => {
    expect(setupSteps({ ...blank, can: { createSpace: false, invite: false, writeHome: false } })).toEqual([]);
    expect(setupSteps({ ...blank, spaces: 1, members: 3, homeWritten: true })).toEqual([]);
  });

  it('calls a level what its administrators called it', () => {
    const steps: SetupStep[] = setupSteps({ ...blank, levelName: 'team' });
    expect(steps.find((s: SetupStep) => s.id === 'space')?.title).toBe('Create your first team');
  });
});
