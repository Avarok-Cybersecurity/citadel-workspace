/**
 * The signed-out host as a phone meets it, over the production machine, store logic and step
 * components. Stand-ins, and why:
 * - the record lives in a Map rather than IndexedDB, which jsdom lacks (the host takes its store);
 * - the in-page agent provision is registered with a worker factory that throws if called, since
 *   onboarding only asks whether one exists and never starts it;
 * - the device is set through navigator.userAgent and matchMedia, which is what it reads.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import MobileOnboardingHost from '../MobileOnboardingHost';
import { provideMobileSeam, resetMobileSeamsForTests } from '@/lib/mobile-onboarding/lane-seams';
import { ONBOARDING_RECORD_KEY, type OnboardingStoreIO } from '@/lib/mobile-onboarding/onboarding-store';
import { UA } from '@/lib/mobile-onboarding/__tests__/user-agents';

const INVITE: { server: string; } = { server: 'acme.example.test' };
const realMatchMedia: typeof window.matchMedia = window.matchMedia;

function asDevice(userAgent: string, standalone: boolean): void {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => userAgent });
  window.matchMedia = (query: string): MediaQueryList => ({
    ...realMatchMedia(query), matches: standalone && /display-mode:\s*standalone/.test(query), media: query,
    addEventListener: () => {}, removeEventListener: () => {},
  }) as unknown as MediaQueryList;
}

function mapStore(): OnboardingStoreIO & { map: Map<string, unknown> } {
  const map: Map<string, unknown> = new Map();
  return { map, get: async (k: string): Promise<unknown> => map.get(k), put: async (k: string, v: unknown): Promise<void> => { map.set(k, v); } };
}

function provisionAgent(): void {
  provideMobileSeam('inPageAgent', {
    createWorker: () => { throw new Error('onboarding never starts the worker'); },
    agent: {
      stun_servers: ['a:1', 'b:2', 'c:3'], backend: { kind: 'in_memory' }, server_certificate: 'required', store_lock_wait_ms: 1_000,
      role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc: 'none',
      direct_path: { probe_interval_ms: 2_000, probe_timeout_ms: 10_000, ack_timeout_ms: 10_000 },
    },
    readyTimeoutMs: 5_000,
    rtcPageHost: null,
  });
}

function Where(): JSX.Element {
  const l: ReturnType<typeof useLocation> = useLocation();
  return <p data-testid="where">{`${l.pathname}${l.search}`}</p>;
}

function host(store: OnboardingStoreIO, pageInvite: typeof INVITE | null): void {
  render(
    <MemoryRouter initialEntries={['/']}>
      <MobileOnboardingHost pageInvite={pageInvite} store={store}><p data-testid="landing">landing</p></MobileOnboardingHost>
      <Where />
    </MemoryRouter>,
  );
}

const stepShown = (): Promise<string | null> => waitFor(() => {
  const el: HTMLElement = screen.getByTestId('mobile-onboarding');
  return el.getAttribute('data-step');
});

beforeEach(() => resetMobileSeamsForTests());
afterEach(() => { window.matchMedia = realMatchMedia; resetMobileSeamsForTests(); });

describe('iPhone Safari, opened from an invite', () => {
  it('shows the install steps with the invite, then the landing page opens the join wizard with it', async () => {
    asDevice(UA.iphoneSafari, false);
    provisionAgent();
    const store: OnboardingStoreIO & { map: Map<string, unknown>; } = mapStore();
    host(store, INVITE);
    expect(await stepShown()).toBe('install');
    expect(screen.getByTestId('install-invite').textContent).toContain(INVITE.server);

    await act(async () => { fireEvent.click(screen.getByTestId('install-continue-in-browser')); });
    await waitFor(() => expect(screen.getByTestId('landing')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/?join=1&server=${INVITE.server}`));
    // Used once: the stored record no longer offers it.
    await waitFor(() => expect(store.map.get(ONBOARDING_RECORD_KEY)).toMatchObject({ invite: null, handoff: 'done', installDeferred: true }));
  });
});

describe('the installed iPhone app, first launch', () => {
  it('refuses what is not an invite, takes one that is, and goes on to the account', async () => {
    asDevice(UA.iphoneSafari, true);
    provisionAgent();
    host(mapStore(), null);
    expect(await stepShown()).toBe('invite-handoff');

    fireEvent.change(screen.getByTestId('handoff-field'), { target: { value: 'two words' } });
    fireEvent.click(screen.getByTestId('handoff-submit'));
    const field: HTMLElement = screen.getByTestId('handoff-field');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field.getAttribute('aria-describedby') ?? '')?.textContent).toMatch(/not an invite/);
    expect(document.activeElement).toBe(field);

    fireEvent.change(screen.getByTestId('handoff-field'), { target: { value: `https://app.example.test/?join=1&server=${INVITE.server}&password=x` } });
    await act(async () => { fireEvent.click(screen.getByTestId('handoff-submit')); });
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/?join=1&server=${INVITE.server}`));
    expect(screen.getByTestId('landing')).toBeTruthy();
  });

  it('stops on a named screen when this build has no in-page agent', async () => {
    asDevice(UA.iphoneSafari, true);
    host(mapStore(), null);
    expect(await stepShown()).toBe('invite-handoff');
    await act(async () => { fireEvent.click(screen.getByTestId('handoff-skip')); });
    await waitFor(() => expect(screen.getByTestId('mobile-onboarding').getAttribute('data-step')).toBe('agent-unavailable'));
    expect(screen.queryByTestId('landing')).toBeNull();
  });
});

describe('inside another app', () => {
  it('asks to open the link in the browser, with Chrome reopening this very page on Android', async () => {
    asDevice(UA.facebookAndroid, false);
    host(mapStore(), INVITE);
    expect(await stepShown()).toBe('open-in-browser');
    expect(screen.getByTestId('open-in-chrome').getAttribute('href')).toMatch(/^intent:\/\//);
  });
});
