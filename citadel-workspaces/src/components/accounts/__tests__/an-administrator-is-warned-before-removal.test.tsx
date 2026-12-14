/**
 * Removing an account this device saw administer its workspace says, before the red button, that
 * the workspace may be left with no owner or admin: the workspace server keeps no rule against it.
 * Real: the dialog. Nothing is mocked.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { RemoveAccountDialog, type RemovalCandidate } from '../RemoveAccountDialog';

const ADA: RemovalCandidate = { username: 'ada', server: 'tidewater.example', cid: 7n, signedIn: false, administers: true };

afterEach(cleanup);

describe('the confirmation for an administrator', () => {
  it('warns that the workspace may be left without one', () => {
    render(<RemoveAccountDialog candidate={ADA} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByTestId('remove-account-admin-warning')).toHaveTextContent("ada administers tidewater.example. If it is the workspace's only owner or admin, the workspace is left with none");
  });

  it('says nothing of it for an account that does not administer (control)', () => {
    render(<RemoveAccountDialog candidate={{ ...ADA, administers: false }} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.queryByTestId('remove-account-admin-warning')).toBeNull();
    expect(screen.getByRole('alertdialog')).toHaveTextContent("This deletes the account ada from tidewater.example and from this device. It can't be undone.");
  });
});
