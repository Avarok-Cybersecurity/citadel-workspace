/**
 * Removing an account this device saw administer its workspace says, before the red button, that
 * the workspace may be left with no owner or admin: the workspace server keeps no rule against it.
 * Real: the dialog. Nothing is mocked.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { RemoveAccountDialog, type RemovalCandidate } from '../RemoveAccountDialog';

const ADA: RemovalCandidate = { username: 'ada', server: 'tidewater.example', cid: 7n, signedIn: true, administers: true };

afterEach(cleanup);

it('keeps its words while it closes', () => {
  // Radix keeps a closing dialog for as long as its element has an exit animation.
  const style: HTMLStyleElement = document.head.appendChild(document.createElement('style'));
  style.textContent = '[data-state="open"] { animation-name: enter; } [data-state="closed"] { animation-name: exit; }';
  const dialog = (candidate: RemovalCandidate | null): JSX.Element => <RemoveAccountDialog candidate={candidate} onCancel={vi.fn()} onConfirm={vi.fn()} />;
  const { rerender } = render(dialog({ ...ADA, signedIn: false }));
  rerender(dialog(null));
  expect(screen.getByTestId('remove-account-dialog')).toHaveAttribute('data-state', 'closed');
  expect(screen.getByTestId('remove-account-dialog')).toHaveTextContent('This removes ada on tidewater.example from this device only.');
  style.remove();
});

describe('the confirmation for an administrator', () => {
  it('warns that the workspace may be left without one', () => {
    render(<RemoveAccountDialog candidate={ADA} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByTestId('remove-account-admin-warning')).toHaveTextContent("ada administers tidewater.example. If it is the workspace's only owner or admin, the workspace is left with none");
  });

  it('says nothing of it for a signed-out account, which stays on the server', () => {
    render(<RemoveAccountDialog candidate={{ ...ADA, signedIn: false }} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.queryByTestId('remove-account-admin-warning')).toBeNull();
  });

  it('says nothing of it for an account that does not administer (control)', () => {
    render(<RemoveAccountDialog candidate={{ ...ADA, administers: false }} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.queryByTestId('remove-account-admin-warning')).toBeNull();
    expect(screen.getByRole('alertdialog')).toHaveTextContent("This deletes the account ada from tidewater.example and from this device. It can't be undone.");
  });
});
