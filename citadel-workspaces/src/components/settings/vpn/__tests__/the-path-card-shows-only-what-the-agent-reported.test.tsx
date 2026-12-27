/**
 * The path card draws the path the agent reports, live, and no other: not one it has not reported,
 * not one whose reports stopped, and none while the tunnel is down.
 *
 * The real panel, requests and notifications; the agent's side of the socket is fake-vpn-agent.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { VpnCarrier, VpnState, VpnView } from 'citadel-internal-service-wasm-client';
import { eventEmitter } from '@/lib/event-emitter';
import { toGraph } from '@/lib/network-path/graph';
import { SAMPLE_CIDS, sampleTopology } from '@/test/network-topology-sample';
import { connectedView, FRANKFURT, offView } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { AGAIN_WITHIN_MS, NOT_KNOWN, reported, withLive } from '@/lib/vpn/__tests__/live-path-fixtures';
import { VpnPanel } from '../VpnPanel';
import { fakeVpnAgent, notify, signedIn } from './fake-vpn-agent';

const NOW: number = Date.UTC(2026, 11, 26, 14, 5, 0);
const EARLIER: number = NOW - 600_000;
const up: VpnView = connectedView();
const JORDAN: VpnCarrier = { Contact: { cid: SAMPLE_CIDS.jordan } };

const RELAY: VpnCarrier = { Relay: { name: 'relay-1' } };

const card = (): HTMLElement => screen.getByTestId('vpn-path-card');
const pathShown = (): string | null => card().getAttribute('data-path');
const hops = (): string[] => within(card()).getAllByTestId('vpn-hop').map((h: HTMLElement): string => h.textContent ?? '');
const since = (): string | null => card().querySelector('time')?.getAttribute('datetime') ?? null;
const wait = (ms: number): Promise<void> => act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); });

function saysNoPath(): void {
  expect(card()).not.toHaveTextContent(/direct/i);
  expect(card()).not.toHaveTextContent(/Jordan/);
  expect(within(card()).queryAllByTestId('vpn-link').filter((l: HTMLElement): boolean => l.dataset.quality === 'good')).toHaveLength(0);
  expect(within(card()).queryByTestId('vpn-rates')).toBeNull();
  expect(since()).toBeNull();
}

async function open(holds: VpnView): Promise<void> {
  fakeVpnAgent({ holds });
  render(<MemoryRouter><VpnPanel resolveCid={signedIn} workspace="Avarok" managesNetwork={false} policyApi={null} hosted graph={toGraph(sampleTopology(1n, 0))} /></MemoryRouter>);
  await wait(0);
}

beforeEach((): void => { vi.useFakeTimers({ now: NOW }); });
afterEach((): void => { vi.useRealTimers(); });

describe('the path card draws the path the agent reported', () => {
  it.each<[string, VpnCarrier, string[]]>([
    ['direct', 'Direct', ['You', 'Frankfurt', 'Internet']],
    ['relay', RELAY, ['You', 'a relay', 'Frankfurt', 'Internet']],
  ])('%s, and since when', async (shown: string, carrier: VpnCarrier, names: string[]) => {
    await open(withLive(up, reported(carrier, EARLIER)));
    expect(pathShown()).toBe(shown);
    expect(hops()).toEqual(names);
    expect(since()).toBe(new Date(EARLIER).toISOString());
  });

  it('through a contact, named as the session\'s network names them', async () => {
    await open(withLive(up, reported(JORDAN, EARLIER)));
    expect(pathShown()).toBe('contact');
    expect(hops()[1]).toContain('Jordan');
    expect(card()).not.toHaveTextContent(/direct/i);
  });

  it('a contact the network does not hold is "a contact", never a guessed name', async () => {
    await open(withLive(up, reported({ Contact: { cid: 777n } }, EARLIER)));
    expect(hops()[1]).toBe('a contact');
  });

  it('a contact the agent cannot name is "a contact"', async () => {
    await open(withLive(up, reported({ Contact: { cid: null } }, EARLIER)));
    expect(pathShown()).toBe('contact');
    expect(screen.getByTestId('vpn-path-since')).toHaveTextContent(/^Goes through a contact since .+\.$/);
  });

  it('a figure the agent has not measured is left out', async () => {
    await open(withLive(up, reported('Direct', EARLIER, { rtt_ms: null, sent_bps: null })));
    expect(pathShown()).toBe('direct');
    expect(card()).not.toHaveTextContent(/\d ms|Mbit/);
    expect(screen.getByTestId('vpn-sentence')).toHaveTextContent(/^Through Frankfurt\.$/);
    expect(document.body).not.toHaveTextContent(/undefined|NaN|· ·/);
  });
});

describe('a path nobody reported is not drawn', () => {
  it('an agent that reports none: the card says so, with no path and no rates', async () => {
    await open(up);
    saysNoPath();
    expect(pathShown()).toBe('unreported');
  });

  it('the agent does not know yet', async () => {
    await open(withLive(up, NOT_KNOWN));
    saysNoPath();
    expect(pathShown()).toBe('unknown');
  });

  it.each<[string, VpnState]>([
    ['connecting', 'Connecting'],
    ['reconnecting', { Reconnecting: { attempt: 2, next_try_ms: 5_000, because: null } }],
    ['blocked', 'Blocked'],
    ['stopped', { Stopped: 'ExitStopped' }],
  ])('the tunnel is down (%s): none, even with the last report still attached', async (_name: string, state: VpnState) => {
    await open(withLive({ ...up, status: { ...up.status, state } }, reported('Direct', EARLIER)));
    saysNoPath();
    expect(pathShown()).toBe('down');
  });

  it.each<[string, unknown]>([
    ['missing', undefined],
    ['null', null],
    ['the workspace server, which cannot carry the VPN', 'WorkspaceServer'],
    ['a word this page does not know', 'Satellite'],
    ['a shape this page does not know', { Satellite: { cid: SAMPLE_CIDS.jordan } }],
  ])('a carrier that is %s is not known, never direct', async (_name: string, carrier: unknown) => {
    await open(withLive(up, reported(carrier as VpnCarrier, EARLIER)));
    saysNoPath();
    expect(pathShown()).toBe('unknown');
  });

  it('a path reported without its time is drawn without one', async () => {
    await open(withLive(up, reported(RELAY, EARLIER, { since_utc_ms: null })));
    expect(pathShown()).toBe('relay');
    expect(since()).toBeNull();
  });
});

describe('no path, and why', () => {
  it.each<[string, VpnView, string]>([
    ['the tunnel is down', { ...up, status: { ...up.status, state: 'Blocked' } }, 'The path is shown once the VPN is connected.'],
    ['the agent does not know', withLive(up, NOT_KNOWN), 'Finding out which path the VPN is using.'],
    ['the agent does not say', up, "This version of the Citadel agent doesn't say which path the VPN is using."],
  ])('%s', async (_name: string, view: VpnView, sentence: string) => {
    await open(view);
    expect(screen.getByText(sentence)).toBeInTheDocument();
  });

  it('the agent stopped saying', async () => {
    await open(withLive(up, reported('Direct', EARLIER)));
    act((): void => { eventEmitter.emit('agent-socket-state', { up: false }); });
    expect(screen.getByText("The agent has stopped reporting the path, so it isn't shown.")).toBeInTheDocument();
  });
});

describe('off, or paused by the person: which server would be used, and no path', () => {
  const chosen: VpnView = offView({ settings: { ...offView().settings, server: { WorkspaceServer: { cid: FRANKFURT.cid } } } });
  const paused: VpnState = { Paused: { until_ms: BigInt(NOW + 60_000) } };
  it.each<[string, VpnView]>([
    ['off', chosen],
    ['paused, with the last report still attached', withLive({ ...up, settings: { ...chosen.settings, enabled: true }, status: { ...up.status, state: paused } }, reported(JORDAN, EARLIER))],
  ])('%s', async (_name: string, view: VpnView) => {
    await open(view);
    saysNoPath();
    expect(pathShown()).toBe('preview');
    expect(within(card()).getByTestId('vpn-path-spoken')).toHaveTextContent('If turned on: You, then Frankfurt, then the internet.');
  });
});

describe('the path changes while the card is open', () => {
  it('the card follows each report, with the new time', async () => {
    await open(withLive(up, reported('Direct', EARLIER)));
    notify(withLive(up, reported(JORDAN, NOW)));
    expect(pathShown()).toBe('contact');
    expect(since()).toBe(new Date(NOW).toISOString());
    notify(withLive(up, reported(RELAY, NOW + 1_000)));
    expect(pathShown()).toBe('relay');
    expect(card()).not.toHaveTextContent(/Jordan/);
    expect(since()).toBe(new Date(NOW + 1_000).toISOString());
  });

  it('a path that stopped being known leaves the card, and is not announced as direct', async () => {
    await open(withLive(up, reported(JORDAN, EARLIER)));
    notify(withLive(up, NOT_KNOWN));
    saysNoPath();
    expect(pathShown()).toBe('unknown');
    expect(screen.queryByTestId('vpn-path-note')).toBeNull();
  });

  it.each<[string, VpnCarrier, VpnCarrier, string]>([
    ['a contact to direct', JORDAN, 'Direct', 'Now direct.'],
    ['a contact to a relay', JORDAN, RELAY, 'Now through a relay.'],
    ['direct to a contact', 'Direct', JORDAN, 'Now through Jordan (volunteer).'],
  ])('a reported change from %s is announced as that', async (_name: string, from: VpnCarrier, to: VpnCarrier, note: string) => {
    await open(withLive(up, reported(from, EARLIER)));
    expect(screen.queryByTestId('vpn-path-note')).toBeNull();
    notify(withLive(up, reported(to, NOW)));
    expect(screen.getByTestId('vpn-path-note')).toHaveTextContent(note);
  });

  it.each<[string, VpnCarrier]>([['direct', 'Direct'], ['a relay', RELAY]])('a path that becomes known (%s) is drawn and announced as no change', async (_name: string, carrier: VpnCarrier) => {
    await open(withLive(up, NOT_KNOWN));
    notify(withLive(up, reported(carrier, EARLIER)));
    expect(pathShown()).toBe(carrier === 'Direct' ? 'direct' : 'relay');
    expect(screen.queryByTestId('vpn-path-note')).toBeNull();
  });
});

describe('the reports stop coming', () => {
  it('the path stays through one late report, then leaves the card, and the next report brings it back', async () => {
    await open(withLive(up, reported('Direct', EARLIER)));
    await wait(AGAIN_WITHIN_MS + 500);
    expect(pathShown()).toBe('direct');
    await wait(AGAIN_WITHIN_MS * 2);
    saysNoPath();
    expect(pathShown()).toBe('stopped');
    notify(withLive(up, reported('Direct', EARLIER)));
    expect(pathShown()).toBe('direct');
  });

  it('reports that keep coming unchanged keep the path on the card', async () => {
    await open(withLive(up, reported('Direct', EARLIER)));
    for (let i: number = 0; i < 6; i += 1) {
      await wait(AGAIN_WITHIN_MS);
      notify(withLive(up, reported('Direct', EARLIER)));
    }
    expect(pathShown()).toBe('direct');
  });

  it('the connection to the agent drops: the path leaves the card at once', async () => {
    await open(withLive(up, reported('Direct', EARLIER)));
    act((): void => { eventEmitter.emit('agent-socket-state', { up: false }); });
    saysNoPath();
    expect(pathShown()).toBe('stopped');
  });
});
