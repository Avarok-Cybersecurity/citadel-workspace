/**
 * Removing a device and removing a signed-out account from this device each say, before the person
 * goes on, what may not work afterwards; neither is stopped by it.
 * The agent's answers are handed in; the screens are real.
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, type RenderResult } from '@testing-library/react';
import type { AccountDevices } from '@/lib/device-pairing/account-devices';
import { RemoveAccountDialog, type RemovalCandidate } from '@/components/accounts/RemoveAccountDialog';
import { DevicesSection } from '../DevicesSection';
import type { PairingPorts } from '../pairing-ports';

const FILES: string = "If you've ever made a new recovery phrase, some files may not open on your other devices";

describe('what may not work afterwards', () => {
  it('is said before a device is removed, which can still be removed', async () => {
    const accountDevices: AccountDevices = {
      standing: async () => ({ role: 'Primary', deviceIdHex: 'aa', identityFingerprint: 'fp', isLastDevice: false }),
      list: async () => ({ role: 'Primary', devices: [{ device_id_hex: 'bb', label: 'Phone', fingerprint: 'fp', certified_at_s: 1n, revoked: false }] }),
      revoke: vi.fn(async () => ({ revocationEpoch: 1n, published: true, notPublished: null })),
    };
    render(<DevicesSection username="alice" ports={{ accountDevices: (): AccountDevices => accountDevices } as unknown as PairingPorts} cid={7n} />);
    fireEvent.click(await screen.findByTestId('revoke-device'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(`${FILES}: before you remove it, save copies of the files stored from it.`);
    fireEvent.click(screen.getByTestId('confirm-revoke-device'));
    expect(accountDevices.revoke).toHaveBeenCalledOnce();
  });

  it('is said before a signed-out account is removed here, which one press still does', () => {
    const ada: RemovalCandidate = { username: 'ada', server: 'a.example', cid: 7n, signedIn: false, administers: false };
    const onConfirm: Mock = vi.fn();
    const view: RenderResult = render(<RemoveAccountDialog candidate={ada} onCancel={vi.fn()} onConfirm={onConfirm} />);
    expect(screen.getByTestId('remove-account-files-note')).toHaveTextContent('may not open anywhere else afterwards. Keep your recovery phrase, including any old one.');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('This removes ada on a.example from this device only.');
    fireEvent.click(screen.getByTestId('remove-account-confirm'));
    expect(onConfirm.mock.calls).toEqual([[ada]]);
    view.rerender(<RemoveAccountDialog candidate={{ ...ada, signedIn: true }} onCancel={vi.fn()} onConfirm={onConfirm} />);
    expect(screen.queryByTestId('remove-account-files-note')).toBeNull();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('This deletes the account ada from a.example and from this device.');
  });
});
