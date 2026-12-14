/**
 * Up-front discovery in the pop-up: the page's citadel-control-plane meta (filled with "/api" by
 * the hosted deployment) points the main sign-in's own discovery at /api/admission/<slug> on this
 * host, so a workspace that asks for the check shows it before the first Continue. Doubled at the
 * I/O seams only: window.fetch (the HTTP answer) and Turnstile (fake-turnstile.ts).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor, type RenderResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ALWAYS_FAIL, ALWAYS_PASS, installFakeTurnstile, type FakeTurnstile } from '@/components/admission/__tests__/fake-turnstile';
import { AdmissionRefusal } from '@/lib/admission/refusal';
import { CONTROL_PLANE_META } from '@/lib/onboarding/control-plane-config';
import type { ConsentCredentials } from '../consent-backend';
import type { SignInFailure } from '../consent-state';
import { SignInStep } from '../SignInStep';

type Submit = (c: ConsentCredentials) => void;
const SERVER: string = 'wss://acme.work.avarok.net/';

let turnstile: FakeTurnstile;
let fetchSpy: MockInstance<typeof window.fetch>;
let meta: HTMLMetaElement;
const answering = (body: unknown, status: number = 200): void => {
  fetchSpy.mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
};
const asked = (): string[] => fetchSpy.mock.calls.map(([url]) => String(url));

beforeEach(() => {
  turnstile = installFakeTurnstile();
  meta = document.createElement('meta');
  meta.name = CONTROL_PLANE_META;
  meta.content = '/api';
  document.head.appendChild(meta);
  fetchSpy = vi.spyOn(window, 'fetch');
});
afterEach(() => { delete window.turnstile; meta.remove(); fetchSpy.mockRestore(); });

function shown(onSubmit: Submit = vi.fn<Submit>()): (error: SignInFailure | null) => void {
  const view: RenderResult = render(<SignInStep host="acme.work.avarok.net" serverAddress={SERVER} busy={false} error={null} onSubmit={onSubmit} onWithDevice={() => undefined} />);
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ana' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
  return (error) => view.rerender(<SignInStep host="acme.work.avarok.net" serverAddress={SERVER} busy={false} error={error} onSubmit={onSubmit} onWithDevice={() => undefined} />);
}
const continueButton = (): HTMLElement => screen.getByRole('button', { name: 'Continue' });

describe('the served page', () => {
  it('ships the meta tag the deployment fills, empty', () => {
    const html: string = readFileSync(resolve(__dirname, '../../../oauth-consent.html'), 'utf8');
    expect(html).toContain(`<meta name="${CONTROL_PLANE_META}" content="" />`);
  });
});

describe('a workspace that asks for the check', () => {
  it('shows it on first render, asked of this workspace on this host, and holds Continue for a token', async () => {
    answering({ turnstile: { required: true, siteKey: ALWAYS_FAIL } });
    shown();
    await waitFor(() => expect(turnstile.rendered).toHaveLength(1));
    expect(asked()).toEqual(['/api/admission/acme']);
    expect(turnstile.rendered[0]).toMatchObject({ sitekey: ALWAYS_FAIL, action: 'sign-in', cData: 'acme' });
    expect(continueButton()).toBeDisabled();
  });

  it('signs in with the token once the check is done, before any refusal', async () => {
    answering({ turnstile: { required: true, siteKey: ALWAYS_PASS } });
    const onSubmit = vi.fn<Submit>();
    shown(onSubmit);
    await waitFor(() => expect(turnstile.issued).toHaveLength(1));
    await waitFor(() => expect(continueButton()).toBeEnabled());
    fireEvent.click(continueButton());
    expect(onSubmit).toHaveBeenCalledWith({ username: 'ana', password: 'pw', passkey: false, admissionToken: turnstile.issued[0] });
  });
});

describe('a workspace that asks for none', () => {
  it('shows no widget and signs in with no token', async () => {
    answering({ turnstile: { required: false, siteKey: ALWAYS_PASS } });
    const onSubmit = vi.fn<Submit>();
    shown(onSubmit);
    await waitFor(() => expect(asked()).toHaveLength(1));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('admission-check')).toBeNull();
    fireEvent.click(continueButton());
    expect(onSubmit).toHaveBeenCalledWith({ username: 'ana', password: 'pw', passkey: false, admissionToken: null });
  });
});

describe('discovery that cannot answer', () => {
  it('shows nothing up front, then the check the refusal publishes', async () => {
    answering({ error: 'unavailable' }, 503);
    const failWith: (error: SignInFailure | null) => void = shown();
    await waitFor(() => expect(asked()).toHaveLength(1));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('admission-check')).toBeNull();
    expect(continueButton()).toBeEnabled();
    const refusal: AdmissionRefusal = new AdmissionRefusal('admission_required', 'check', { siteKey: ALWAYS_PASS, identity: 'acme' });
    act(() => failWith({ message: 'check', admission: refusal, offerDevice: false }));
    await waitFor(() => expect(turnstile.rendered).toHaveLength(1));
    expect(turnstile.rendered[0]).toMatchObject({ sitekey: ALWAYS_PASS, cData: 'acme' });
  });
});
