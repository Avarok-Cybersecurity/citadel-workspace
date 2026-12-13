/**
 * The header's security chip and the identity screens it opens, through the real header.
 *
 * Control (run by hand): make PeerKeyChangedDialog call `onAccept(presented)` when it opens →
 * "nothing is accepted until the person clicks Accept" fails.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { P2PChatHeader } from '../../P2PChatHeader';
import type { PeerIdentityView } from '@/lib/peer-identity/wire';

const MINE: string = 'aaaa-bbbb-cccc-dddd';
const PINNED: string = 'mmmm-nnnn-pppp-qqqq';
const NEW_KEY: string = 'wwww-xxxx-yyyy-zzzz';

function mark(view: PeerIdentityView | null, onAccept: (fp: string) => Promise<void> = vi.fn(async () => {})): ReturnType<typeof render> {
  return render(
    <P2PChatHeader onBack={null} peerName="Bob" peerUsername="bob" peerPresence={null} peerTyping={false}
      isConnected isRegistered paused={false} connectionRoute={null} supervisor={null}
      identity={{ view, onAccept }} onSettingsClick={vi.fn()} onOpenFiles={null} />,
  );
}

describe('the security chip', () => {
  it('claims only encryption before the agent answers, and opens nothing', () => {
    mark(null);
    expect(screen.queryByTestId('peer-identity-mark')).toBeNull();
    expect(screen.getByTestId('chat-security-chip').textContent).toBe('End-to-end encrypted');
  });

  it('shows a verified peer and opens the safety number', () => {
    mark({ own: MINE, pinned: PINNED, pending: null });
    const button: HTMLElement = screen.getByTestId('peer-identity-mark');
    expect(button.dataset.kind).toBe('verified');
    expect(button.textContent).toBe('Encrypted · Verified');
    expect(button.getAttribute('aria-label')).toBe('End-to-end encrypted, identity verified');
    fireEvent.click(button);
    const lines: string[] = screen.getAllByTestId('safety-number-line').map((el: HTMLElement) => el.textContent ?? '');
    expect(lines).toEqual([MINE, PINNED]);
  });

  it('shows a session its agent did not sign for unverified, with the reason and no number', () => {
    mark({ own: null, pinned: null, pending: null });
    const button: HTMLElement = screen.getByTestId('peer-identity-mark');
    expect(button.dataset.kind).toBe('unverified');
    expect(button.textContent).toBe('Encrypted · Verify');
    fireEvent.click(button);
    expect(screen.getByTestId('peer-safety-number').textContent).toContain('did not sign this conversation');
    expect(screen.queryByTestId('safety-number-line')).toBeNull();
  });
});

describe('a changed key', () => {
  const changed: PeerIdentityView = { own: MINE, pinned: PINNED, pending: NEW_KEY };

  it('raises the screen with both keys, and nothing is accepted until the person clicks Accept', async () => {
    const onAccept: Mock = vi.fn(async () => {});
    mark(changed, onAccept);
    const dialog: HTMLElement = await screen.findByTestId('peer-key-changed');
    expect(screen.getByTestId('peer-key-previous').textContent).toBe(PINNED);
    expect(screen.getByTestId('peer-key-presented').textContent).toBe(NEW_KEY);
    expect(dialog.textContent).toContain("Bob's key changed");
    expect(onAccept).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('peer-key-accept'));
    await waitFor(() => expect(onAccept).toHaveBeenCalledWith(NEW_KEY));
    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it('Cancel accepts nothing, and the chip reopens the screen', async () => {
    const onAccept: Mock = vi.fn(async () => {});
    mark(changed, onAccept);
    await screen.findByTestId('peer-key-changed');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('peer-key-changed')).toBeNull());
    expect(onAccept).not.toHaveBeenCalled();
    const button: HTMLElement = screen.getByTestId('peer-identity-mark');
    expect(button.dataset.kind).toBe('changed');
    expect(button.textContent).toBe('Key changed · Review');
    fireEvent.click(button);
    expect(await screen.findByTestId('peer-key-changed')).toBeTruthy();
  });

  it('keeps the screen open with the agent\'s reason when the accept is refused', async () => {
    mark(changed, async () => { throw new Error('no changed key is waiting for this peer'); });
    await screen.findByTestId('peer-key-changed');
    fireEvent.click(screen.getByTestId('peer-key-accept'));
    const alert: HTMLElement = await screen.findByRole('alert');
    await waitFor(() => expect(alert.textContent).toContain('no changed key is waiting'));
    expect(screen.getByTestId('peer-key-changed')).toBeTruthy();
  });
});
