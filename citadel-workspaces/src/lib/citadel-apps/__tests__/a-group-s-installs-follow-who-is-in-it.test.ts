/**
 * A peer group's installs follow who is in the group, told by the browsers the server takes it
 * from: the installer's tells who joined and who left, by the username the roster knows them by;
 * every member's own tells that they left; nobody else's says anything. Someone known only by a
 * handle is not named. A refusal that only means "no install of this group names you" is quiet;
 * any other is reported, as is a failure to read who installed the group's installs. Stopped, it
 * tells nothing more. Over the real follower, with the page's event emitter.
 */
import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { EventEmitter } from '@/lib/event-emitter';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import { followGroupChatMembership, installersIn, type GroupChatMembershipIo, type MembershipEvent, type Myself } from '../group-chat-membership';
import type { AppInstall } from 'citadel-workspace-client-ts';

type Sent = { groupId: string; username: string; member: boolean };
type Change = { groupId: string; memberCid: bigint };
type Page = { io: GroupChatMembershipIo; sent: Sent[]; emit: (event: MembershipEvent, change: Change) => void };

const ME: Myself = { cid: 1n, username: 'alice' };

function page(installers: AppsResult<string[]>, answer: AppsResult<string[]>): Page {
  const events: EventEmitter = new EventEmitter();
  const sent: Sent[] = [];
  const names: ReadonlyMap<bigint, string> = new Map<bigint, string>([[1n, 'alice'], [7n, 'dana'], [8n, 'erin']]);
  return {
    sent,
    emit: (event: MembershipEvent, change: Change): void => events.emit<Change>(event, change),
    io: {
      on: (event: MembershipEvent, listener: (change: Change) => void): (() => void) => events.on<Change>(event, listener),
      me: (): Myself => ME,
      usernameOf: (cid: bigint): string | null => names.get(cid) ?? null,
      installersOf: async (): Promise<AppsResult<string[]>> => installers,
      send: async (groupId: string, username: string, member: boolean): Promise<AppsResult<string[]>> => { sent.push({ groupId, username, member }); return answer; },
    },
  };
}

const settle = (): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 0); });
const OK: AppsResult<string[]> = { ok: true, value: ['cal'] };

afterEach(() => vi.restoreAllMocks());

describe("a group's installs follow who is in it", () => {
  it("the installer's browser tells who joined and who left, by username, and nothing once stopped", async () => {
    const p: Page = page({ ok: true, value: ['alice'] }, OK);
    const stop: () => void = followGroupChatMembership(p.io);
    p.emit('group:member-joined', { groupId: '5:9', memberCid: 7n });
    p.emit('group:member-left', { groupId: '5:9', memberCid: 8n });
    p.emit('group:member-joined', { groupId: '5:9', memberCid: 99n });
    await settle();
    stop();
    p.emit('group:member-left', { groupId: '5:9', memberCid: 7n });
    await settle();
    expect(p.sent).toEqual([{ groupId: '5:9', username: 'dana', member: true }, { groupId: '5:9', username: 'erin', member: false }]);
  });

  it("another member's browser tells only that they themselves left", async () => {
    const p: Page = page({ ok: true, value: ['dana'] }, OK);
    followGroupChatMembership(p.io);
    p.emit('group:member-joined', { groupId: '5:9', memberCid: 8n });
    p.emit('group:member-left', { groupId: '5:9', memberCid: 8n });
    p.emit('group:member-left', { groupId: '5:9', memberCid: 1n });
    await settle();
    expect(p.sent).toEqual([{ groupId: '5:9', username: 'alice', member: false }]);
  });

  it('is quiet when no install of the group names this member, and says so for any other refusal or an unread install list', async () => {
    const errors: MockInstance<typeof console.error> = vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    const quiet: Page = page({ ok: true, value: ['alice'] }, { ok: false, refusal: 'Unavailable' });
    followGroupChatMembership(quiet.io);
    quiet.emit('group:member-joined', { groupId: '5:9', memberCid: 7n });
    await settle();
    expect(errors).not.toHaveBeenCalled();
    const loud: Page = page({ ok: true, value: ['alice'] }, { ok: false, refusal: 'ScopeOutsideAudience' });
    followGroupChatMembership(loud.io);
    loud.emit('group:member-joined', { groupId: '5:9', memberCid: 7n });
    await settle();
    expect(errors).toHaveBeenCalledTimes(1);
    const unread: Page = page({ ok: false, refusal: 'NoAnswer' }, OK);
    followGroupChatMembership(unread.io);
    unread.emit('group:member-joined', { groupId: '5:9', memberCid: 7n });
    await settle();
    expect(unread.sent).toEqual([]);
    expect(errors).toHaveBeenCalledTimes(2);
  });

  it("reads a group's installers from the install list, and only that group's", () => {
    const install = (by: string, scope: AppInstall['scope']): AppInstall => ({ installed_by: by, scope } as AppInstall);
    const installs: AppInstall[] = [
      install('alice', { GroupChat: { group_id: '5:9', members: ['alice'] } }),
      install('bob', { GroupChat: { group_id: '5:10', members: ['bob'] } }),
      install('carol', 'Workspace'),
    ];
    expect(installersIn(installs, '5:9')).toEqual(['alice']);
  });
});
