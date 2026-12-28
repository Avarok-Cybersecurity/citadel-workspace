import { describe, it, expect, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, type RenderResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingSignIn } from '@/pages/LandingSignIn';
import type { OrphanSessionWithWorkspace } from '../useOrphanSessions';

/**
 * An account's card pressed while the agent, just restarted, is bringing its session back opens
 * this form. Rendered for real, no module mocked; nothing is submitted.
 */
const session = (username: string, server_address: string): OrphanSessionWithWorkspace =>
  ({ cid: 7n, username, server_address, workspaceName: 'Tidewater Labs' }) as OrphanSessionWithWorkspace;

function opened(): { leave: Mock; comesBack: (which?: OrphanSessionWithWorkspace) => void } {
  const leave: Mock = vi.fn();
  const form = (live: readonly OrphanSessionWithWorkspace[]): JSX.Element => (
    <MemoryRouter>
      <LandingSignIn onSignedIn={() => {}} onCancel={leave} onLeave={() => {}} username="alice" scope="work.example.com" live={live} focusOnOpen />
    </MemoryRouter>
  );
  const { rerender }: RenderResult = render(form([]));
  return { leave, comesBack: (which: OrphanSessionWithWorkspace = session('alice', 'work.example.com')): void => rerender(form([which])) };
}

describe('a sign-in whose session comes back', () => {
  it('goes back to the accounts, which now open in one tap', () => {
    const { leave, comesBack }: ReturnType<typeof opened> = opened();
    expect(leave).not.toHaveBeenCalled();
    comesBack();
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('stays while a password is being typed', () => {
    const { leave, comesBack }: ReturnType<typeof opened> = opened();
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'half of' } });
    comesBack();
    expect(leave).not.toHaveBeenCalled();
  });

  it('stays for another name than the one it was opened with', () => {
    const { leave, comesBack }: ReturnType<typeof opened> = opened();
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'bob' } });
    comesBack();
    expect(leave).not.toHaveBeenCalled();
  });

  it.each([['another account', 'bob', 'work.example.com'], ['one at another server', 'alice', 'other.example.com']])('stays when %s comes back', (_which: string, username: string, server: string) => {
    const { leave, comesBack }: ReturnType<typeof opened> = opened();
    comesBack(session(username, server));
    expect(leave).not.toHaveBeenCalled();
  });
});
