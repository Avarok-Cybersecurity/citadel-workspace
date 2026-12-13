/**
 * @vitest-environment-options { "url": "https://sign-in.acme.example/" }
 *
 * A page on a workspace's custom domain cannot read the workspace's slug from its host, so it asks
 * its own host's bare discovery route, which answers for that workspace and names it: the human
 * check is then drawn bound to it, on the main sign-in (no address to ask for) and in the consent
 * pop-up alike. Hosted workspaces are still asked by slug, and an answer that names a workspace
 * is not taken for another server. Doubled at the edges only: window.fetch and Turnstile.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AdmissionCheck } from '@/components/admission/AdmissionCheck';
import { useAdmissionGate } from '@/components/admission/useAdmissionGate';
import { ALWAYS_PASS, installFakeTurnstile, type FakeTurnstile } from '@/components/admission/__tests__/fake-turnstile';
import { CONTROL_PLANE_META } from '@/lib/onboarding/control-plane-config';
import { SignInStep } from '@/oauth-popup/SignInStep';
import type { ConsentCredentials } from '@/oauth-popup/consent-backend';
import { browserDiscoverAdmission } from '..';
import { answerForServer, type Admission } from '../discovery';

const PAGE: string = 'sign-in.acme.example';
const OWN: Admission = { required: true, siteKey: ALWAYS_PASS, identity: 'acme' };
const ANYWHERE: Admission = { required: false, siteKey: ALWAYS_PASS, identity: null };

let fetchSpy: MockInstance<typeof window.fetch>;
let meta: HTMLMetaElement;
let turnstile: FakeTurnstile;
/** The worker as the change proposed for it answers: the custom host's bare route names its workspace. */
const hostAnswers = (body: Admission): void => {
  fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ turnstile: body }), { headers: { 'content-type': 'application/json' } }));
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

describe('which answer bears on which server', () => {
  it('takes a workspace\'s own answer for this page\'s host, or for a form that names no server', () => {
    expect(window.location.host).toBe(PAGE);
    expect(answerForServer(OWN, undefined, PAGE)).toBe(OWN);
    expect(answerForServer(OWN, `wss://${PAGE}/`, PAGE)).toBe(OWN);
    expect(answerForServer(OWN, PAGE.toUpperCase(), PAGE)).toBe(OWN);
  });

  it('says nothing for another server, and leaves the control plane\'s answer as it was', () => {
    expect(answerForServer(OWN, 'citadel.other.example:12400', PAGE)).toBeNull();
    expect(answerForServer(ANYWHERE, 'citadel.other.example:12400', PAGE)).toBe(ANYWHERE);
    expect(answerForServer(null, undefined, PAGE)).toBeNull();
  });

  it('asks a hosted workspace by slug and anything else of this host', async () => {
    hostAnswers(OWN);
    expect(await browserDiscoverAdmission('acme.work.avarok.net')).toEqual(OWN);
    expect(await browserDiscoverAdmission(`wss://${PAGE}/`)).toEqual(OWN);
    expect(await browserDiscoverAdmission('citadel.other.example:12400')).toBeNull();
    expect(asked()).toEqual(['/api/admission/acme', '/api/admission', '/api/admission']);
  });
});

function MainSignInCheck({ serverAddress }: { serverAddress: string | undefined }): JSX.Element {
  return <AdmissionCheck gate={useAdmissionGate('sign-in', { serverAddress, reauth: false, accountNamed: true })} />;
}

describe('the main sign-in on a custom domain', () => {
  it('draws the check bound to the workspace the host names, without asking for an address', async () => {
    hostAnswers(OWN);
    render(<MainSignInCheck serverAddress={undefined} />);
    await waitFor(() => expect(turnstile.rendered).toHaveLength(1));
    expect(turnstile.rendered[0]).toMatchObject({ action: 'sign-in', cData: 'acme' });
    expect(screen.queryByTestId('admission-workspace')).toBeNull();
  });

  it('still asks for the address where the answer names no workspace (the control host)', async () => {
    hostAnswers({ ...ANYWHERE, required: true });
    render(<MainSignInCheck serverAddress={undefined} />);
    expect(await screen.findByTestId('admission-workspace')).toBeInTheDocument();
    expect(turnstile.rendered).toHaveLength(0);
  });
});

describe('the consent pop-up on a custom domain', () => {
  it('shows the check bound to this host\'s workspace before the first Continue, and sends its token', async () => {
    hostAnswers(OWN);
    const onSubmit: (c: ConsentCredentials) => void = vi.fn();
    render(<SignInStep host={PAGE} serverAddress={`wss://${PAGE}/`} busy={false} error={null} onSubmit={onSubmit} onWithDevice={() => undefined} />);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ana' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
    await waitFor(() => expect(turnstile.issued).toHaveLength(1));
    expect(asked()).toEqual(['/api/admission']);
    expect(turnstile.rendered[0]).toMatchObject({ action: 'sign-in', cData: 'acme' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onSubmit).toHaveBeenCalledWith({ username: 'ana', password: 'pw', passkey: false, admissionToken: turnstile.issued[0] });
  });
});
