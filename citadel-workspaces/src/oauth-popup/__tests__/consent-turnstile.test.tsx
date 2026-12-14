/**
 * The pop-up's human check is the main sign-in's (useAdmissionGate, AdmissionCheck): shown when
 * the workspace asks, one fresh token per attempt, carried to Connect by the flow. Turnstile is
 * doubled at its I/O seam (fake-turnstile.ts, Cloudflare's always-pass TEST key); discovery asks
 * nothing here, as on the served page, which has no control plane to ask.
 */
import { act, fireEvent, render, screen, waitFor, type RenderResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALWAYS_PASS, installFakeTurnstile, type FakeTurnstile } from '@/components/admission/__tests__/fake-turnstile';
import { AdmissionRefusal } from '@/lib/admission/refusal';
import type { ConsentCredentials } from '../consent-backend';
import type { SignInFailure } from '../consent-state';
import { SignInStep } from '../SignInStep';

type Submit = (c: ConsentCredentials) => void;
const SERVER: string = 'wss://acme.work.avarok.net/';
const refusal = (reason: 'admission_required' | 'admission_failed'): SignInFailure => {
  const error: AdmissionRefusal = new AdmissionRefusal(reason, reason, reason === 'admission_required' ? { siteKey: ALWAYS_PASS, identity: 'acme' } : null);
  return { message: error.message, admission: error, offerDevice: false };
};

let turnstile: FakeTurnstile;
beforeEach(() => { turnstile = installFakeTurnstile(); });
afterEach(() => { delete window.turnstile; });

function typed(onSubmit: ReturnType<typeof vi.fn<Submit>>): (error: SignInFailure | null) => void {
  const view: RenderResult = render(<SignInStep host="acme.work.avarok.net" serverAddress={SERVER} busy={false} error={null} onSubmit={onSubmit} onWithDevice={() => undefined} />);
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ana' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
  return (error) => view.rerender(<SignInStep host="acme.work.avarok.net" serverAddress={SERVER} busy={false} error={error} onSubmit={onSubmit} onWithDevice={() => undefined} />);
}
const continueButton = (): HTMLElement => screen.getByRole('button', { name: 'Continue' });

describe('a workspace that asks for no check', () => {
  it('shows no widget and signs in with no token', () => {
    const onSubmit = vi.fn<Submit>();
    typed(onSubmit);
    expect(screen.queryByTestId('turnstile')).toBeNull();
    fireEvent.click(continueButton());
    expect(onSubmit).toHaveBeenCalledWith({ username: 'ana', password: 'pw', passkey: false, admissionToken: null });
  });
});

describe('a workspace that asks for the check', () => {
  it('shows the widget its refusal published, holds Continue until a token, and sends that token', async () => {
    const onSubmit = vi.fn<Submit>();
    const failWith: (error: SignInFailure | null) => void = typed(onSubmit);
    act(() => failWith(refusal('admission_required')));
    expect(screen.getByTestId('turnstile')).toBeTruthy();
    expect(continueButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Use a passkey' })).toBeDisabled();
    await waitFor(() => expect(turnstile.rendered[0]).toMatchObject({ sitekey: ALWAYS_PASS, action: 'sign-in', cData: 'acme' }));
    await waitFor(() => expect(continueButton()).toBeEnabled());
    fireEvent.click(continueButton());
    expect(onSubmit).toHaveBeenLastCalledWith({ username: 'ana', password: 'pw', passkey: false, admissionToken: turnstile.issued[0] });
  });

  it('never sends a token twice: each attempt spends one, and the next waits for a fresh one', async () => {
    const onSubmit = vi.fn<Submit>();
    const failWith: (error: SignInFailure | null) => void = typed(onSubmit);
    act(() => failWith(refusal('admission_required')));
    await waitFor(() => expect(continueButton()).toBeEnabled());
    fireEvent.click(continueButton());
    expect(continueButton()).toBeDisabled();
    act(() => failWith(refusal('admission_failed')));
    await waitFor(() => expect(continueButton()).toBeEnabled());
    fireEvent.click(continueButton());
    const tokens: (string | null)[] = onSubmit.mock.calls.map(([c]) => c.admissionToken);
    expect(tokens).toEqual([turnstile.issued[0], turnstile.issued[1]]);
    expect(new Set(tokens).size).toBe(2);
    expect(turnstile.resets).toBeGreaterThanOrEqual(1);
  });

  it('answers an admission refusal on the check, not as a sign-in error', () => {
    const failWith = typed(vi.fn<Submit>());
    act(() => failWith(refusal('admission_required')));
    expect(screen.getByTestId('admission-message')).toBeTruthy();
    expect(screen.queryByTestId('recovery-oauth.sign-in-failed')).toBeNull();
  });
});
