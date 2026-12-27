import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Login } from '../Login';

/**
 * An account's card pressed while the agent, just restarted, is bringing its session back opens
 * this form. Rendered for real, no module mocked; nothing is submitted.
 */
function opened(): { leave: ReturnType<typeof vi.fn>; comesBack: () => void } {
  const leave = vi.fn();
  const form = (isBack: boolean): JSX.Element => (
    <MemoryRouter>
      <Login onNext={() => {}} onCancel={leave} initialUsername="alice" scope="work.example.com" isBack={isBack} />
    </MemoryRouter>
  );
  const { rerender } = render(form(false));
  return { leave, comesBack: (): void => rerender(form(true)) };
}

describe('a sign-in whose session comes back', () => {
  it('goes back to the accounts, which now open in one tap', () => {
    const { leave, comesBack } = opened();
    expect(leave).not.toHaveBeenCalled();
    comesBack();
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('stays while a password is being typed', () => {
    const { leave, comesBack } = opened();
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'half of' } });
    comesBack();
    expect(leave).not.toHaveBeenCalled();
  });

  it('stays for another name than the one it was opened with', () => {
    const { leave, comesBack } = opened();
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'bob' } });
    comesBack();
    expect(leave).not.toHaveBeenCalled();
  });
});
