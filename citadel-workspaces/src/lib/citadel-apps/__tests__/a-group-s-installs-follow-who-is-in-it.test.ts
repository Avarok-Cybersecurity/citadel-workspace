/**
 * A peer group's installs follow who is in the group: when the page learns that someone joined or
 * left, it tells the server, by the username the roster knows them by. Someone known only by a
 * handle is not named (no install could name them; another member's browser will). A refusal that
 * only means "no install of this group names you" is quiet; any other is reported. Stopped, it
 * tells nothing more. Over the real follower, with the page's event emitter.
 */
import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { EventEmitter } from '@/lib/event-emitter';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import { followGroupChatMembership, type GroupChatMembershipIo, type MembershipEvent } from '../group-chat-membership';

type Sent = { groupId: string; username: string; member: boolean };
type Change = { groupId: string; memberCid: bigint };

type Page = { io: GroupChatMembershipIo; sent: Sent[]; emit: (event: MembershipEvent, change: Change) => void };

function page(answer: AppsResult<string[]>): Page {
  const events: EventEmitter = new EventEmitter();
  const sent: Sent[] = [];
  const names: ReadonlyMap<bigint, string> = new Map<bigint, string>([[7n, 'dana'], [8n, 'erin']]);
  return {
    sent,
    emit: (event: MembershipEvent, change: Change): void => events.emit<Change>(event, change),
    io: {
      on: (event: MembershipEvent, listener: (change: Change) => void): (() => void) => events.on<Change>(event, listener),
      usernameOf: (cid: bigint): string | null => names.get(cid) ?? null,
      send: async (groupId: string, username: string, member: boolean): Promise<AppsResult<string[]>> => { sent.push({ groupId, username, member }); return answer; },
    },
  };
}

const settle = (): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 0); });

afterEach(() => vi.restoreAllMocks());

describe("a group's installs follow who is in it", () => {
  it('tells the server who joined and who left, by username, and nothing once stopped', async () => {
    const p: Page = page({ ok: true, value: ['cal'] });
    const stop: () => void = followGroupChatMembership(p.io);
    p.emit('group:member-joined', { groupId: '5:9', memberCid: 7n });
    p.emit('group:member-left', { groupId: '5:9', memberCid: 8n });
    p.emit('group:member-joined', { groupId: '5:9', memberCid: 99n });
    stop();
    p.emit('group:member-left', { groupId: '5:9', memberCid: 7n });
    await settle();
    expect(p.sent).toEqual([{ groupId: '5:9', username: 'dana', member: true }, { groupId: '5:9', username: 'erin', member: false }]);
  });

  it('is quiet when no install of the group names this member, and says so for any other refusal', async () => {
    const errors: MockInstance<typeof console.error> = vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    const quiet: Page = page({ ok: false, refusal: 'Unavailable' });
    followGroupChatMembership(quiet.io);
    quiet.emit('group:member-joined', { groupId: '5:9', memberCid: 7n });
    await settle();
    expect(errors).not.toHaveBeenCalled();
    const loud: Page = page({ ok: false, refusal: 'ScopeOutsideAudience' });
    followGroupChatMembership(loud.io);
    loud.emit('group:member-joined', { groupId: '5:9', memberCid: 7n });
    await settle();
    expect(errors).toHaveBeenCalledTimes(1);
  });
});
