/**
 * An invitation is a question, not a membership.
 *
 * `group:invite-received` used to go straight to applyGroupInvite, which added
 * the group and sent `GroupRespondRequest { response: true }` -- the invitee
 * was a member before they had seen the invitation. The agent does not
 * auto-accept (requests/group/respond_request.rs waits for exactly this
 * request), so the choice was always the UI's to offer.
 *
 * And an answer is done when the server says so, not when it is sent: "Joined"
 * used to appear, with the group in the sidebar, for a join the server went on
 * to refuse.
 *
 * Mocked: the websocket (the I/O boundary -- the assertions are about which
 * request would leave the browser, and the server's answers are fed back as the
 * wire messages they are), the connection lookup that request needs for its
 * cid, and the toast renderer. Everything between is production code.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { noSessionUsername } from '@/test-utils/no-session-username';

const h: { sent: Array<Record<string, unknown>>; failSend: boolean; toasts: Array<Record<string, unknown>> } = vi.hoisted(() => ({
  sent: [], failSend: false, toasts: [],
}));

vi.mock('@/lib/websocket-service', () => ({
  websocketService: {
    sendMessage: async (request: Record<string, unknown>): Promise<void> => {
      if (h.failSend) throw new Error('socket closed');
      h.sent.push(request);
    },
  },
}));

vi.mock('@/lib/connection', () => ({
  connectionManager: {
    getConnectionInfo: (): { cid: bigint; username: string } => ({ cid: 33n, username: 'bob' }),
    getTabSelectedSession: async (): Promise<null> => null,
  },
}));

vi.mock('@/hooks/use-toast', () => ({ toast: (t: Record<string, unknown>): void => { h.toasts.push(t); } }));

import { eventEmitter } from '@/lib/event-emitter';
import { getGroups, startGroupEventBindings } from '../group-store';
import { toGroupEvents } from '../group-events';
import { groupIdToKey } from '../group-key';
import { getPendingInvites } from '../group-invites';
import { inviteAnswers, type InviteAnswer } from '../invite-answers';
import { answerInvite } from '../respond-to-invite';
import type { GroupInvitePayload } from '@/hooks/use-group-state-invite';

const SELF: bigint = 33n;
let seq: number = 0;
function invite(): GroupInvitePayload {
  seq += 1;
  return { groupId: `11:${900 + seq}`, groupName: '', inviterId: '11', inviterUsername: 'alice' };
}

const sent = (name: string): Array<Record<string, unknown>> => h.sent.flatMap((r) => (name in r ? [r[name] as Record<string, unknown>] : []));
const pending = (inv: GroupInvitePayload): boolean => getPendingInvites().some((p) => p.groupId === inv.groupId);
const inGroup = (inv: GroupInvitePayload): boolean => getGroups().some((g) => g.id === inv.groupId);
const state = (inv: GroupInvitePayload): InviteAnswer | undefined => inviteAnswers.get().get(inv.groupId);

/** A message from the agent, mapped as the socket's are. */
function hear(message: Record<string, unknown>): void {
  for (const event of toGroupEvents(message, SELF, 'bob', (cid: bigint): string => cid.toString())) eventEmitter.emit(event.name, event.payload);
}
async function request(name: string, count: number = 1): Promise<Record<string, unknown>> {
  await vi.waitFor((): void => expect(sent(name)).toHaveLength(count));
  return sent(name)[count - 1];
}
const succeeded = (inv: GroupInvitePayload, asked: Record<string, unknown>): void => hear({ GroupRespondRequestSuccess: { cid: SELF, group_key: groupIdToKey(inv.groupId), request_id: asked.request_id } });
const refused = (asked: Record<string, unknown>): void => hear({ GroupRespondRequestFailure: { cid: SELF, message: 'Group Invite Response Failed.', request_id: asked.request_id } });
/** The server's list of the groups `alice` owns, which is what tells a refusal from a group that is gone. */
async function aliceOwns(keys: readonly string[]): Promise<void> {
  const asked: Record<string, unknown> = await request('GroupListGroupsFor');
  expect(asked.peer_cid).toBe(11n);
  hear({ GroupListGroupsSuccess: { cid: SELF, peer_cid: 11n, group_list: keys.map(groupIdToKey), request_id: asked.request_id } });
}

beforeEach(() => {
  h.sent.length = 0;
  h.toasts.length = 0;
  h.failSend = false;
  startGroupEventBindings(noSessionUsername);
});

describe('an arriving invitation', () => {
  it('is held for an answer: no group and no acceptance', async () => {
    const inv: GroupInvitePayload = invite();
    eventEmitter.emit('group:invite-received', inv);
    expect(pending(inv)).toBe(true);
    expect(inGroup(inv)).toBe(false);
    expect(sent('GroupRespondRequest')).toEqual([]);
  });

  it('is one invitation however many times it is delivered', () => {
    const inv: GroupInvitePayload = invite();
    eventEmitter.emit('group:invite-received', inv);
    eventEmitter.emit('group:invite-received', inv);
    expect(getPendingInvites().filter((p) => p.groupId === inv.groupId)).toHaveLength(1);
  });

  it('removes itself, saying why, when its group ends before it is answered', () => {
    const inv: GroupInvitePayload = invite();
    eventEmitter.emit('group:invite-received', inv);
    hear({ GroupDisconnectNotification: { cid: SELF, group_key: groupIdToKey(inv.groupId), reason: 'ClosedByOwner' } });
    expect(pending(inv)).toBe(false);
    expect(h.toasts, 'one notice, about the invitation').toHaveLength(1);
    expect(h.toasts[0]).toMatchObject({ title: 'Invitation no longer available' });
  });
});

describe('joining', () => {
  it('is not done until the server says so: no group and no "Joined" while it waits', async () => {
    const inv: GroupInvitePayload = invite();
    eventEmitter.emit('group:invite-received', inv);
    const done: Promise<void> = answerInvite(inv, 'join');
    const asked: Record<string, unknown> = await request('GroupRespondRequest');
    expect(asked).toMatchObject({ response: true, invitation: true });
    expect(state(inv)).toEqual({ state: 'answering', answer: 'join' });
    expect(inGroup(inv)).toBe(false);
    expect(h.toasts).toEqual([]);

    succeeded(inv, asked);
    await done;
    expect(inGroup(inv)).toBe(true);
    expect(pending(inv)).toBe(false);
    expect(h.toasts).toContainEqual(expect.objectContaining({ title: 'Joined group' }));
  });

  it('is sent once, however often it is pressed while it waits', async () => {
    const inv: GroupInvitePayload = invite();
    eventEmitter.emit('group:invite-received', inv);
    const done: Promise<void> = answerInvite(inv, 'join');
    await answerInvite(inv, 'decline');
    const asked: Record<string, unknown> = await request('GroupRespondRequest');
    succeeded(inv, asked);
    await done;
    expect(sent('GroupRespondRequest')).toHaveLength(1);
  });

  it('that fails for a group that is still there says so on the invitation, and can be tried again', async () => {
    const inv: GroupInvitePayload = invite();
    eventEmitter.emit('group:invite-received', inv);
    const done: Promise<void> = answerInvite(inv, 'join');
    refused(await request('GroupRespondRequest'));
    await aliceOwns([inv.groupId]);
    await done;
    expect(state(inv)).toMatchObject({ state: 'failed', answer: 'join', message: expect.stringMatching(/ask them to invite you again\.$/) });
    expect(pending(inv)).toBe(true);
    expect(inGroup(inv)).toBe(false);
    expect(h.toasts, 'the invitation itself says it, once').toEqual([]);

    const again: Promise<void> = answerInvite(inv, 'join');
    succeeded(inv, await request('GroupRespondRequest', 2));
    await again;
    expect(inGroup(inv)).toBe(true);
  });

  it('that fails because the group is gone takes the invitation away, with a word why', async () => {
    const inv: GroupInvitePayload = invite();
    eventEmitter.emit('group:invite-received', inv);
    const done: Promise<void> = answerInvite(inv, 'join');
    refused(await request('GroupRespondRequest'));
    await aliceOwns([]);
    await done;
    expect(pending(inv)).toBe(false);
    expect(inGroup(inv)).toBe(false);
    expect(h.toasts).toEqual([expect.objectContaining({ title: 'Invitation no longer available' })]);
  });

  it('that completes late, after it was reported failed, still clears the invitation', async () => {
    const inv: GroupInvitePayload = invite();
    eventEmitter.emit('group:invite-received', inv);
    eventEmitter.emit('group:joined-list-received', { groupIds: [inv.groupId] });
    expect(pending(inv)).toBe(false);
  });
});

describe('declining', () => {
  it('refuses at the server, and leaves once the server has it', async () => {
    const inv: GroupInvitePayload = invite();
    eventEmitter.emit('group:invite-received', inv);
    const done: Promise<void> = answerInvite(inv, 'decline');
    const asked: Record<string, unknown> = await request('GroupRespondRequest');
    expect(asked).toMatchObject({ response: false, invitation: true });
    expect(pending(inv)).toBe(true);
    succeeded(inv, asked);
    await done;
    expect(pending(inv)).toBe(false);
    expect(inGroup(inv)).toBe(false);
  });

  it('that could not be sent keeps the invitation and says so on it', async () => {
    const inv: GroupInvitePayload = invite();
    eventEmitter.emit('group:invite-received', inv);
    h.failSend = true;
    await answerInvite(inv, 'decline');
    expect(pending(inv)).toBe(true);
    expect(state(inv)).toEqual({ state: 'failed', answer: 'decline', message: 'socket closed' });
  });
});
