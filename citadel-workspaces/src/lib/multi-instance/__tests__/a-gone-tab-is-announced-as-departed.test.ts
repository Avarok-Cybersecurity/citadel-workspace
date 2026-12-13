/**
 * The two places the leader learns a tab is gone announce it (`instance:departed`), which is what
 * releases the tab's group holds (group-hold-gate.ts): its goodbye, and a forward to it that went
 * unanswered. An announce is not a departure: a reloading tab announces again under its old id.
 * The handlers, the instance manager and the event emitter are the real ones.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eventEmitter } from '../../event-emitter';
import { handleInstanceAnnounce, handleInstanceGoodbye } from '../channel-messaging';
import type { ChannelMessage } from '../channel-types';
import type { LeaderElectionState } from '../leadership-signals';
import { makeForwardFallback, type ForwardFallback } from '../router-forwarding';

const departed: string[] = [];
let stop: () => void = (): void => undefined;
beforeEach(() => {
  departed.length = 0;
  stop = eventEmitter.on('instance:departed', (d: { instanceId: string }): void => { departed.push(d.instanceId); });
});
afterEach(() => stop());

const state = (): LeaderElectionState => ({ lastLeaderHeartbeat: 0, leaderCheckInterval: null, heartbeatInterval: null, initTime: 0, challenge: null, send: (): void => undefined });
const from = (type: ChannelMessage['type'], sender: string): ChannelMessage => ({ type, targetInstanceId: '*', senderInstanceId: sender, timestamp: 0, payload: { cid: null } });

describe('a tab the leader learns is gone', () => {
  it('is announced as departed on its goodbye', () => {
    handleInstanceGoodbye(state(), from('instance-goodbye', 'tab-2'));
    expect(departed).toEqual(['tab-2']);
  });

  it('is announced as departed when a forward to it goes unanswered', () => {
    const fallback: ForwardFallback = makeForwardFallback(() => undefined, () => true);
    fallback({ MessageNotification: { cid: 1n } }, 'MessageNotification', 'tab-3', ['tab-3']);
    expect(departed).toEqual(['tab-3']);
  });

  it('is not announced as departed when it announces itself again', () => {
    handleInstanceAnnounce(state(), from('instance-announce', 'tab-4'));
    expect(departed).toEqual([]);
  });
});
