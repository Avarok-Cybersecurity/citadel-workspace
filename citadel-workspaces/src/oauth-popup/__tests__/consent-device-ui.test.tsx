/**
 * "Sign in with another device" on the pop-up's screens: offered first when this window holds no
 * such account, walked through the main sign-in's own SignInWithDevice to the sign-in after it,
 * with the human check where the workspace asks for one, a way out of every stop, and nothing
 * written to the browser's storage on the way. Real components, JoinFlow and ApproveFlow; the
 * agents are the deterministic stand-ins, and fetch and Turnstile are doubled at their edges.
 */
import { act, fireEvent, render, screen, waitFor, type RenderResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { PairingPorts } from '@/components/devices/pairing-ports';
import { ALWAYS_FAIL, ALWAYS_PASS, installFakeTurnstile, type FakeTurnstile } from '@/components/admission/__tests__/fake-turnstile';
import { AgentRefusal } from '@/lib/device-pairing/agent-ask';
import { ApproveFlow } from '@/lib/device-pairing/approve-flow';
import type { PairingTiming } from '@/lib/device-pairing/flow-common';
import type { JoiningAgent } from '@/lib/device-pairing/pairing-agent';
import { CONTROL_PLANE_META } from '@/lib/onboarding/control-plane-config';
import { SignInServerRefusal } from '@/lib/sessions/sign-in-server';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox, noSignInHere, type MemoryDropBox } from '@/test-utils/device-pairing-fakes';
import type { DeviceKeyCredentials } from '../consent-backend';
import type { ConsentPairing } from '../consent-pairing';
import { forThisWindowOnly } from '../consent-pairing';
import { signInFailureOf, type SignInFailure } from '../consent-state';
import { ConsentScreenView } from '../ConsentApp';
import { DeviceSignInStep } from '../DeviceSignInStep';

const SERVER: string = 'wss://acme.work.avarok.net/';
/** Real waits, kept short: the drop box is polled as the shipped flow polls it. */
const TIMING: PairingTiming = {
  pollMs: 5, deadlineMs: 60_000, offlineMs: 1_000, now: (): number => Date.now(),
  wait: (ms: number): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, ms); }),
};
type Submit = (c: DeviceKeyCredentials) => void;

/** The UI's own site, where the approving device has the app open (lib/device-pairing/pairing-origin.ts). */
const PAIRING_ORIGIN: string = 'https://work.avarok.net';
const LABEL: string = 'Sign-in for notes.example';

/** These cases look at the screens, not at what the session is told of the pairing (consent-pairing.test.ts). */
const NOT_HEARD = (): void => undefined;

interface World { pairing: ConsentPairing; approve: ApproveFlow }

function world(joining: JoiningAgent = forThisWindowOnly(fakeJoiningAgent('popup', { cid: 42n, username: 'ana.ruiz', serverAddress: 'acme.work.avarok.net', primary: false }), NOT_HEARD)): World {
  const box: MemoryDropBox = memoryDropBox();
  const approve: ApproveFlow = new ApproveFlow({ signedInQuietly: (): Promise<boolean> => noSignInHere.quietly(0n),
    agent: fakeApprovingAgent('laptop', 'Phone'), dropBox: box, ownOrigin: PAIRING_ORIGIN, handover: false, seenDigests: new Set<string>(), timing: TIMING,
  }, (): void => undefined);
  const ports: PairingPorts = {
    origin: PAIRING_ORIGIN, dropBox: box, joiningAgent: () => joining, timing: TIMING, seenDigests: new Set<string>(),
    signInHere: noSignInHere,
    approvingAgent: () => { throw new Error('not here'); }, accountDevices: () => { throw new Error('not here'); },
    decoder: () => Promise.reject(new Error('not here')), getUserMedia: null, scanIntervalMs: 50,
  };
  return { pairing: { ports, deviceLabel: LABEL }, approve };
}

async function untilPaired(w: World): Promise<void> {
  expect(screen.getByTestId('pairing-device-label')).toHaveValue(LABEL);
  fireEvent.click(screen.getByTestId('pairing-show-code'));
  const code: HTMLElement = await screen.findByTestId('pairing-code-text');
  // The code names the UI's drop box, the one the approving app reads, not this page's.
  expect((code as HTMLInputElement).value).toMatch(new RegExp(`@${PAIRING_ORIGIN.replace(/\./g, '\\.')}$`));
  await act(async () => { expect(await w.approve.scan((code as HTMLInputElement).value)).toBe(true); });
  fireEvent.click(await screen.findByTestId('pairing-codes-match'));
  await act(async () => { await w.approve.answer(true); });
  await screen.findByTestId('consent-device-paired');
}

let fetchSpy: MockInstance<typeof window.fetch>;
let meta: HTMLMetaElement;
let turnstile: FakeTurnstile;
const discoveryAnswers = (required: boolean, siteKey: string = ALWAYS_PASS): void => {
  fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ turnstile: { required, siteKey } }), { headers: { 'content-type': 'application/json' } }));
};
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  turnstile = installFakeTurnstile();
  meta = document.createElement('meta');
  meta.name = CONTROL_PLANE_META;
  meta.content = '/api';
  document.head.appendChild(meta);
  fetchSpy = vi.spyOn(window, 'fetch');
  discoveryAnswers(false);
});
afterEach(() => { delete window.turnstile; meta.remove(); fetchSpy.mockRestore(); vi.restoreAllMocks(); });

const noSuchAccount: SignInFailure = signInFailureOf(new SignInServerRefusal('no_such_account', 'ana.ruiz'));

describe('the offer', () => {
  it('is made first when this window holds no such account, and leads into the pairing', () => {
    render(<ConsentScreenView screen={{ step: 'sign-in', busy: false, error: noSuchAccount }} host="acme.work.avarok.net" serverAddress={SERVER}
      flow={null} pairing={world().pairing} close={() => undefined} />);
    expect(screen.getByTestId('consent-with-device')).toHaveAttribute('data-offered', 'true');
    fireEvent.click(screen.getByTestId('consent-with-device'));
    expect(screen.getByTestId('sign-in-with-device')).toBeInTheDocument();
  });

  it('is not pressed on a person whose password was simply wrong', () => {
    const wrong: SignInFailure = signInFailureOf(new Error('That username and password do not match.'));
    expect(wrong.offerDevice).toBe(false);
    render(<ConsentScreenView screen={{ step: 'sign-in', busy: false, error: wrong }} host="acme.work.avarok.net" serverAddress={SERVER}
      flow={null} pairing={world().pairing} close={() => undefined} />);
    expect(screen.getByTestId('consent-with-device')).toHaveAttribute('data-offered', 'false');
  });
});

describe('after the other device approves', () => {
  it('signs in with the enrolled key, writing nothing to the browser on the way', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const opened = globalThis.indexedDB ? vi.spyOn(globalThis.indexedDB, 'open') : null;
    const onSubmit = vi.fn<Submit>();
    const w: World = world();
    render(<DeviceSignInStep serverAddress={SERVER} pairing={w.pairing} busy={false} error={null} onSubmit={onSubmit} onBack={() => undefined} />);
    await untilPaired(w);
    // The password form's failure that led here is not this step's.
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('consent-device-continue'));
    expect(onSubmit).toHaveBeenCalledWith({ username: 'ana.ruiz', joinedCid: 42n, admissionToken: null });
    expect(setItem).not.toHaveBeenCalled();
    if (opened !== null) expect(opened).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('holds Continue for the human check where the workspace asks for one, and sends its token', async () => {
    discoveryAnswers(true);
    const onSubmit = vi.fn<Submit>();
    const w: World = world();
    render(<DeviceSignInStep serverAddress={SERVER} pairing={w.pairing} busy={false} error={null} onSubmit={onSubmit} onBack={() => undefined} />);
    await untilPaired(w);
    await waitFor(() => expect(turnstile.rendered).toHaveLength(1));
    expect(turnstile.rendered[0]).toMatchObject({ action: 'sign-in', cData: 'acme' });
    await waitFor(() => expect(screen.getByTestId('consent-device-continue')).toBeEnabled());
    fireEvent.click(screen.getByTestId('consent-device-continue'));
    expect(onSubmit).toHaveBeenCalledWith({ username: 'ana.ruiz', joinedCid: 42n, admissionToken: turnstile.issued[0] });
  });

  it('does not sign in before the check is passed', async () => {
    discoveryAnswers(true, ALWAYS_FAIL);
    const onSubmit = vi.fn<Submit>();
    const w: World = world();
    render(<DeviceSignInStep serverAddress={SERVER} pairing={w.pairing} busy={false} error={null} onSubmit={onSubmit} onBack={() => undefined} />);
    await untilPaired(w);
    await waitFor(() => expect(turnstile.rendered).toHaveLength(1));
    expect(screen.getByTestId('consent-device-continue')).toBeDisabled();
  });

  it('offers to try again when that sign-in fails', async () => {
    const onSubmit = vi.fn<Submit>();
    const w: World = world();
    const view: RenderResult = render(<DeviceSignInStep serverAddress={SERVER} pairing={w.pairing} busy={false} error={noSuchAccount} onSubmit={onSubmit} onBack={() => undefined} />);
    await untilPaired(w);
    // The password form's failure that led here is not this step's to show.
    expect(screen.queryByText(noSuchAccount.message)).toBeNull();
    fireEvent.click(screen.getByTestId('consent-device-continue'));
    view.rerender(<DeviceSignInStep serverAddress={SERVER} pairing={w.pairing} busy={false} error={signInFailureOf(new Error('The workspace refused this device.'))} onSubmit={onSubmit} onBack={() => undefined} />);
    expect(screen.getByText('The workspace refused this device.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });
});

describe('a page that names no drop box', () => {
  it('refuses device sign-in, says so, and goes back to the password form', () => {
    const onBack = vi.fn<() => void>();
    render(<DeviceSignInStep serverAddress={SERVER} pairing={null} busy={false} error={null} onSubmit={vi.fn<Submit>()} onBack={onBack} />);
    expect(screen.getByTestId('pairing-stopped')).toHaveAttribute('data-stop', 'no-drop-box');
    expect(screen.queryByTestId('pairing-show-code')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /ok/i }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('a pairing that stops', () => {
  it('when the codes differ, says so and starts again', async () => {
    const w: World = world();
    render(<DeviceSignInStep serverAddress={SERVER} pairing={w.pairing} busy={false} error={null} onSubmit={vi.fn<Submit>()} onBack={() => undefined} />);
    fireEvent.click(screen.getByTestId('pairing-show-code'));
    const code: HTMLElement = await screen.findByTestId('pairing-code-text');
    await act(async () => { await w.approve.scan((code as HTMLInputElement).value); });
    fireEvent.click(await screen.findByTestId('pairing-codes-differ'));
    expect(await screen.findByTestId('pairing-stopped')).toHaveAttribute('data-stop', 'codes-differ');
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(screen.getByTestId('pairing-show-code')).toBeInTheDocument();
  });

  it('when the agent refuses, says so; and Back returns to the password form', async () => {
    const refusing: JoiningAgent = { ...fakeJoiningAgent('popup', { cid: 42n, username: 'ana.ruiz', serverAddress: 'x', primary: false }),
      begin: async () => { throw new AgentRefusal('the agent could not start a pairing', 'refused'); } };
    const onBack: () => void = vi.fn();
    render(<DeviceSignInStep serverAddress={SERVER} pairing={world(forThisWindowOnly(refusing, NOT_HEARD)).pairing} busy={false} error={null} onSubmit={vi.fn<Submit>()} onBack={onBack} />);
    fireEvent.click(screen.getByTestId('pairing-show-code'));
    expect(await screen.findByTestId('pairing-stopped')).toHaveAttribute('data-stop', 'agent');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with a password instead' }));
    expect(onBack).toHaveBeenCalled();
  });
});
