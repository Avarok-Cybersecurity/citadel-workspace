/**
 * The leader's group holds, wired (group-hold-gate.ts): a tab the leader learns is gone
 * (`instance:departed`, emitted on its goodbye and when a forward to it goes unanswered) holds
 * nothing, a tab that stops leading forgets what it kept, and a kept leave is answered to the tab
 * that sent it. The router is mocked: it is the singleton whose BroadcastChannel delivery is
 * tested elsewhere; what is asserted here is which tab the answer is addressed to.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routed: { pending: [string, string][]; messages: Record<string, unknown>[] } = { pending: [], messages: [] };
vi.mock('../instance-inbound-router', () => ({
  instanceInboundRouter: {
    registerPendingRequest: (id: string, tab: string): void => { routed.pending.push([id, tab]); },
    routeMessage: (m: Record<string, unknown>): boolean => { routed.messages.push(m); return true; },
  },
}));

const { eventEmitter } = await import('../../event-emitter');
const { heldAtLeader } = await import('../group-hold-gate');
const { GROUP_HOLD } = await import('../group-holds');

const KEY: Readonly<{ cid: bigint; mgid: bigint }> = { cid: 5n, mgid: 9n };
const hold: Record<string, unknown> = { [GROUP_HOLD]: { cid: 100n, group_key: KEY } };
const leave = (id: string): Record<string, unknown> => ({ GroupLeave: { cid: 100n, group_key: KEY, request_id: id } });

beforeEach(() => {
  eventEmitter.emit('instance:leader-changed', { isLeader: false, leaderId: '' });
  routed.pending = [];
  routed.messages = [];
});

describe('the leader\'s group holds', () => {
  it('a kept leave is answered to the tab that sent it', () => {
    heldAtLeader(hold, 'tab-1');
    heldAtLeader(hold, 'tab-2');
    expect(heldAtLeader(leave('r-2'), 'tab-2')).toBe(true);
    expect(routed.pending).toEqual([['r-2', 'tab-2']]);
    expect(routed.messages).toEqual([{ GroupLeaveSuccess: { cid: 100n, group_key: KEY, request_id: 'r-2' } }]);
  });

  it('a departed tab holds nothing', () => {
    heldAtLeader(hold, 'tab-1');
    heldAtLeader(hold, 'tab-2');
    eventEmitter.emit('instance:departed', { instanceId: 'tab-1' });
    expect(heldAtLeader(leave('r-2'), 'tab-2'), 'the departed tab still kept the group').toBe(false);
  });

  it('a tab that stops leading forgets what it kept', () => {
    heldAtLeader(hold, 'tab-1');
    eventEmitter.emit('instance:leader-changed', { isLeader: false, leaderId: 'tab-9' });
    expect(heldAtLeader(leave('r-2'), 'tab-2')).toBe(false);
  });
});
