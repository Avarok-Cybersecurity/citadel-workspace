/** The pop-up's failures declare a way out (lib/recovery-route/surfaces/oauth.ts), and it works. */
import { fireEvent, render, screen, type RenderResult } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { oauthRefusalSurface } from '@/lib/recovery-route/surfaces/oauth';
import type { ConsentCredentials } from '../consent-backend';
import { RefusedStep } from '../OutcomeSteps';
import { SignInStep } from '../SignInStep';

function signInFailedOnce(): { readonly onSubmit: ReturnType<typeof vi.fn<(c: ConsentCredentials) => void>>; readonly rerenderWithError: () => void } {
  const onSubmit = vi.fn<(c: ConsentCredentials) => void>();
  const view: RenderResult = render(<SignInStep host="h.example" serverAddress="wss://h.example/" busy={false} error={null} onSubmit={onSubmit} onWithDevice={() => undefined} />);
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'alice' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw-1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  return { onSubmit, rerenderWithError: () => view.rerender(<SignInStep host="h.example" serverAddress="wss://h.example/" busy={false} error={{ message: 'No match.', admission: null, offerDevice: false }} onSubmit={onSubmit} onWithDevice={() => undefined} />) };
}

describe('a failed sign-in', () => {
  it('Try again repeats the attempt that failed', async () => {
    const { onSubmit, rerenderWithError } = signInFailedOnce();
    rerenderWithError();
    fireEvent.click(await screen.findByTestId('recovery-control-retry'));
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenLastCalledWith({ username: 'alice', password: 'pw-1', passkey: false, admissionToken: null });
  });

  it('Fix it puts the cursor in the password', async () => {
    const { rerenderWithError } = signInFailedOnce();
    rerenderWithError();
    fireEvent.click(await screen.findByTestId('recovery-control-fix-input'));
    expect(document.activeElement).toBe(screen.getByLabelText('Password'));
  });
});

describe('a refusal', () => {
  it('closes the window from its one control', () => {
    const close = vi.fn<() => void>();
    render(<RefusedStep reason="attempt_expired" close={close} />);
    fireEvent.click(screen.getByTestId('recovery-control-acknowledge'));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('names an admin problem apart from the rest', () => {
    expect(oauthRefusalSurface('use_not_permitted')).toBe('oauth.use-not-permitted');
    expect(oauthRefusalSurface('attempt_expired')).toBe('oauth.refused');
    render(<RefusedStep reason="use_not_permitted" close={() => undefined} />);
    expect(screen.getByTestId('recovery-oauth.use-not-permitted')).toBeTruthy();
  });
});
