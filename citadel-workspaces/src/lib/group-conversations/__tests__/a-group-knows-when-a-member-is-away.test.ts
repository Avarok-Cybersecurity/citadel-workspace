/**
 * A peer group's read position takes a slot of an away member's backlog (the server holds at most
 * 1,000 messages per member and group, and drops what comes after). Whether anyone is away is what
 * the server's newest delivery report for the group said: held for someone, or not delivered
 * because they are offline or their backlog is full. Before any report, assume someone is.
 *
 * No mocks: the outcome store is driven directly, as the delivery report translator drives it.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { GroupDelivery } from '@avarok/citadel-protocol-types';
import { expectSendOutcome, forgetSendOutcomes, groupHoldsForAway, recordSendOutcome } from '../group-send-outcomes';

const GROUP: string = '7:42';
const OTHER: string = '7:43';
let sends: number = 0;

function answer(groupId: string, delivery: GroupDelivery): void {
  sends += 1;
  const requestId: string = `request-${sends}`;
  expectSendOutcome(requestId, groupId, `message-${sends}`);
  recordSendOutcome(requestId, { delivery });
}

const relayed = (stored: bigint[], notDelivered: [bigint, 'Offline' | 'BacklogFull' | 'Unreachable'][]): GroupDelivery =>
  ({ Relayed: { delivered: [8n], stored, not_delivered: notDelivered } });

describe('whether a peer group has a member away', () => {
  beforeEach((): void => { forgetSendOutcomes(); });

  it('is assumed before the server has answered any send', () => {
    expect(groupHoldsForAway(GROUP)).toBe(true);
  });

  it('is no once everyone had the newest send delivered', () => {
    answer(GROUP, relayed([], []));
    expect(groupHoldsForAway(GROUP)).toBe(false);
  });

  it('is yes while the server holds a send for someone, or could not deliver it because they are offline or full', () => {
    answer(GROUP, relayed([9n], []));
    expect(groupHoldsForAway(GROUP)).toBe(true);
    answer(GROUP, relayed([], [[9n, 'Offline']]));
    expect(groupHoldsForAway(GROUP)).toBe(true);
    answer(GROUP, relayed([], [[9n, 'BacklogFull']]));
    expect(groupHoldsForAway(GROUP)).toBe(true);
  });

  it('follows the newest report, and one group\'s report says nothing of another', () => {
    answer(GROUP, relayed([9n], []));
    answer(OTHER, relayed([], []));
    answer(GROUP, relayed([], []));
    expect(groupHoldsForAway(GROUP)).toBe(false);
    answer(OTHER, relayed([9n], []));
    expect(groupHoldsForAway(GROUP)).toBe(false);
    expect(groupHoldsForAway(OTHER)).toBe(true);
  });
});
