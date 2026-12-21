/**
 * The removal notice in the page: it names who removed each contact, only in the session the
 * removal was for, offers a new request, and goes when closed.
 *
 * Mocked: the connection (which session this tab holds; a network singleton) and the
 * registration service (it sends a request over the socket). The notice store, the wire reader
 * and the dialog are the real ones.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import { CONTACTS_REMOVED_EVENT, dismiss, recordRemoved } from '@/lib/contacts-removed/pending';
import { RemovedContactsDialog } from '../RemovedContactsDialog';

const SELF: bigint = 11n;
const OTHER_SESSION: bigint = 12n;
const registerPeer: ReturnType<typeof vi.fn<(peer: bigint) => Promise<void>>> = vi.fn(async (_peer: bigint): Promise<void> => undefined);

vi.mock('@/lib/connection', () => ({
  connectionManager: { getConnectionInfo: (): { cid: bigint } => ({ cid: SELF }) },
}));
vi.mock('@/lib/p2p-registration-service', () => ({
  p2pRegistrationService: { registerPeer: (peer: bigint): Promise<void> => registerPeer(peer) },
}));

function removed(cid: bigint, endedBy: 'Peer' | 'ThisAccount' | 'Unknown'): void {
  act((): void => {
    recordRemoved({ cid, removed: [{ peerCid: 5n, peerUsername: 'sam', reason: endedBy }] });
    eventEmitter.emit(CONTACTS_REMOVED_EVENT, cid);
  });
}

describe('RemovedContactsDialog', () => {
  afterEach((): void => { dismiss(SELF); dismiss(OTHER_SESSION); registerPeer.mockClear(); });

  it('says the contact removed you', () => {
    render(<RemovedContactsDialog />);
    removed(SELF, 'Peer');
    expect(screen.getByTestId('removed-contacts').textContent).toContain('sam removed you as a contact.');
  });

  it("stays shut for another session's removal", () => {
    render(<RemovedContactsDialog />);
    removed(OTHER_SESSION, 'Peer');
    expect(screen.queryByTestId('removed-contacts')).toBeNull();
  });

  it('sends a new request once, and closes', async () => {
    render(<RemovedContactsDialog />);
    removed(SELF, 'Unknown');
    fireEvent.click(screen.getByRole('button', { name: 'Send request again' }));
    expect(registerPeer).toHaveBeenCalledWith(5n);
    expect(screen.getByRole('button', { name: 'Request sent' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByTestId('removed-contacts')).toBeNull();
  });

  it('shows a removal that came before the dialog was there', () => {
    act((): void => recordRemoved({ cid: SELF, removed: [{ peerCid: 5n, peerUsername: 'sam', reason: 'ThisAccount' }] }));
    render(<RemovedContactsDialog />);
    expect(screen.getByTestId('removed-contacts').textContent).toContain('on one of your devices');
  });
});
