/**
 * The sign-in form is drawn in the page, in the first screen's card, not as a dialog opened from a
 * button (owner decision, 2026-12-14). Its steps off the form (another device, recovery) still open
 * over it as a dialog, and Escape gives the form back. "Back" is there only where there is something
 * to go back to: the account cards, when "Use another account" opened the form in their place.
 *
 * Rendered for real -- no module is mocked; nothing is submitted, so nothing reaches the agent.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Login } from '../Login';

afterEach(cleanup);

function drawLogin(props: { onCancel?: () => void; focusOnOpen?: boolean }): void {
  render(<MemoryRouter><Login onNext={() => {}} initialUsername={undefined} {...props} /></MemoryRouter>);
}

describe('the sign-in form', () => {
  it('is in the page: no dialog, no scrim over the page', () => {
    drawLogin({});
    expect(screen.getByTestId('login-form')).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    expect(screen.getByTestId('login-submit')).toHaveTextContent('Sign in');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('.fixed.inset-0')).toBeNull();
  });

  it('offers Back only where there is something to go back to', () => {
    drawLogin({});
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    cleanup();
    const onCancel: Mock<() => void> = vi.fn();
    drawLogin({ onCancel });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('takes the keyboard only when it was asked for by a press', () => {
    drawLogin({});
    expect(document.activeElement).not.toBe(screen.getByLabelText('Username'));
    cleanup();
    drawLogin({ focusOnOpen: true });
    expect(document.activeElement).toBe(screen.getByLabelText('Username'));
  });

  it('opens "Sign in with another device" over itself as a dialog, and Escape gives the form back', async () => {
    drawLogin({});
    fireEvent.click(screen.getByTestId('login-with-device'));
    const dialog: HTMLElement = await screen.findByRole('dialog', { name: 'Sign in with another device' });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('login-form')).toBeInTheDocument();
  });
});
