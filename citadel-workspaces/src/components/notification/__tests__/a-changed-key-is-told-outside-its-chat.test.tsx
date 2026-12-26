/**
 * A contact's identity key changed while their chat was closed: the bell says so once per key,
 * its card opens the chat, and the open chat's own screen is not doubled. The real bell installs
 * the listener; the agent's report arrives on the app's emitter as the socket delivers it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { registerViewedPeerChat } from '@/components/call/call-stage-presence';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { eventEmitter } from '@/lib/event-emitter';
import { notificationService, type Notification } from '@/lib/notification-service';
import { keyChangeSettled } from '@/lib/peer-identity/key-changed-notice';
import NotificationCenter from '../NotificationCenter';
import NotificationItem from '../NotificationItem';

const ME: bigint = 11n;
const BOB: bigint = 22n;
const report = (presented: string, cid: bigint = ME): void => {
  eventEmitter.emit('websocket-message', { PeerIdentityKeyChangedNotification: { cid, peer_cid: BOB, pinned_fingerprint: 'mmmm-nnnn', presented_fingerprint: presented, request_id: null } });
};
const told = (cid: bigint = ME): Notification[] => notificationService.getNotificationsForCid(cid.toString()).filter((n: Notification): boolean => n.sourceId === `peer-key:${cid}:${BOB}`);

beforeEach((): void => { render(<MemoryRouter><ConfirmDialogProvider><NotificationCenter /></ConfirmDialogProvider></MemoryRouter>); });
afterEach((): void => { keyChangeSettled(ME, BOB); keyChangeSettled(33n, BOB); });

describe("a contact's changed key, with their chat closed", () => {
  it('is one entry that says to check with them first, however often it is reported', () => {
    report('wwww-xxxx');
    report('wwww-xxxx');
    expect(told()).toHaveLength(1);
    expect(told()[0].title).toMatch(/'s key changed$/);
    expect(told()[0].content).toBe('Check with them before you accept it.');
  });

  it('is replaced by a further key, and goes when the key is accepted', () => {
    report('wwww-xxxx');
    const first: string = told()[0].id;
    report('yyyy-zzzz');
    expect(told()).toHaveLength(1);
    expect(told()[0].id).not.toBe(first);
    keyChangeSettled(ME, BOB);
    expect(told()).toHaveLength(0);
  });

  it('opens the chat when activated, and accepts nothing itself', async () => {
    report('wwww-xxxx');
    const opened: unknown[] = [];
    const off: () => void = eventEmitter.on('p2p:open-conversation', (payload: unknown): void => { opened.push(payload); });
    render(<MemoryRouter><NotificationItem notification={told()[0]} /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: /accept/i })).toBeNull();
    await userEvent.click(screen.getByText('Check with them before you accept it.'));
    off();
    expect(opened).toEqual([expect.objectContaining({ peerCid: BOB })]);
  });

  it("belongs to the account it was reported to, not another signed in here", () => {
    report('wwww-xxxx', 33n);
    expect(told(ME)).toHaveLength(0);
    expect(told(33n)).toHaveLength(1);
    expect(notificationService.getNotificationsForCid(ME.toString()).some((n: Notification): boolean => n.sourceId?.startsWith('peer-key:') === true)).toBe(false);
  });
});

describe('with the chat open', () => {
  it('nothing is added: the chat raises the changed-key screen itself', () => {
    const leave: () => void = registerViewedPeerChat(BOB);
    report('wwww-xxxx');
    leave();
    report('wwww-xxxx');
    expect(told()).toHaveLength(0);
  });
});
