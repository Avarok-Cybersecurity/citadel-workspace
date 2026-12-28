/**
 * Settings → Network's first card: this session's connections, with rates only where the agent
 * counted them, "not reported" from one that does not count, and an honest word when it goes quiet.
 *
 * Doubled: the agent, at the page's one seam with it (src/test/network-map-fake.ts), and the TURN
 * port. The store, the rates, the map and every component are the shipped ones.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { networkPathStore } from '@/lib/network-path/session-network';
import { MAP_CID } from '@/test/network-map-fake';
import { NetworkSettings } from '../../NetworkSettings';
import { STALE_AFTER_MS } from '../use-live-network';
import { pass, showMap, stubResizeObserver } from './map-test-kit';

beforeAll(stubResizeObserver);
afterEach(() => { cleanup(); networkPathStore.forget(MAP_CID); });

const figure = (id: string): string => screen.getByTestId(`map-figure-${id}`).textContent ?? '';
const row = (name: string): HTMLElement => {
  const found: HTMLElement | undefined = screen.getAllByTestId('map-connection').find((r) => (r.textContent ?? '').includes(name));
  if (found === undefined) throw new Error(`no connection is ${name}`);
  return found;
};

describe('the map card', () => {
  it('says whose connections it shows, and shows the session\'s true rates once two snapshots allow them', async () => {
    await showMap();
    expect(screen.getByRole('heading', { name: "This device's connections" })).toBeTruthy();
    expect(screen.getByTestId('network-map').textContent).toContain("Other members' traffic isn't shown");
    expect(figure('down')).toContain('Measuring…');
    // 6,000 + 600,000 + 225,000 bytes a second down; 1,500 + 40,000 + 150,000 up.
    await waitFor(() => expect(figure('down')).toMatch(/6\.[567] Mbps/), { timeout: 4_000 });
    expect(figure('up')).toMatch(/1\.[56] Mbps/);
    expect(row('Alex').textContent).toMatch(/4\.[789] Mbps/);
    expect(row('Priya').textContent).not.toMatch(/bps/);
    expect(figure('links')).toContain('Links in use');
    expect(figure('links')).toContain('of ');
    expect(figure('server')).toContain('28 ms');
    expect((await screen.findByTestId('map-rate-graph', undefined, { timeout: 4_000 })).textContent).toMatch(/Last minute.*Peak 6\.[567] Mbps/);
    expect(screen.getByTestId('map-updated').textContent).toBe('Live');
  }, 10_000);

  it('from an agent that counts nothing: says so, and shows no rate and no zero', async () => {
    await showMap({ counts: false });
    await pass(2_200);
    expect(figure('down')).toContain('Not reported');
    expect(screen.getByTestId('map-unreported').textContent).toContain("doesn't report how much it sends and receives");
    expect(screen.getByTestId('network-map').textContent).not.toMatch(/kbps|Mbps/);
    expect(screen.queryByTestId('map-rate-graph')).toBeNull();
  }, 10_000);

  it('says so when the agent has stopped answering, and calls nothing live', async () => {
    // A snapshot stamped long ago is what an agent that went quiet leaves behind.
    await showMap({ now: () => Date.now() - STALE_AFTER_MS - 1 });
    expect(await screen.findByTestId('map-stale')).toBeTruthy();
    expect(figure('down')).toContain('Unknown');
    expect(screen.getByTestId('map-updated').textContent).toMatch(/^Updated \d+ s ago$/);
  }, 10_000);

  it('with nobody connected shows the workspace alone and what will come; with peers left out, how many', async () => {
    await showMap({ alone: true });
    expect(screen.getAllByTestId('map-connection')).toHaveLength(1);
    expect(screen.getByTestId('map-no-peers').textContent).toContain('No peers yet');
    cleanup(); networkPathStore.forget(MAP_CID);
    await showMap({ omittedPeers: 3 });
    expect(screen.getByTestId('map-omitted').textContent).toContain('3 more peers');
  });

  it('before a session or a map, waits in words, without a graph', () => {
    render(<NetworkSettings relays={[]} rtts={new Map()} whyNone={null} api={null} map={null} />);
    expect(within(screen.getByTestId('network-map')).getByTestId('map-waiting')).toBeTruthy();
    expect(screen.queryByTestId('np-canvas')).toBeNull();
  });
});
