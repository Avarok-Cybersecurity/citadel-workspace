/** Settings → Network over the fake agent and the TURN port's fake, for the map's component tests. */
import { act, render, screen, waitFor } from '@testing-library/react';
import { NetworkSettings } from '../../NetworkSettings';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { CitadelRelayView } from '@/lib/turn-servers/citadel-relays';
import { fakeMapAgent, MAP_CID, type FakeMapAgent, type MapAgentOptions } from '@/test/network-map-fake';
import { fakeTurnServers, OFFICE_TURN, type FakeTurnServers } from '@/test/turn-servers-fake';

class NoResize { observe(): void { /* jsdom lays nothing out */ } unobserve(): void { /* nothing observed */ } disconnect(): void { /* nothing observed */ } }
/** jsdom has no ResizeObserver; React Flow only re-measures with it, which a test cannot see anyway. */
export function stubResizeObserver(): void {
  if (typeof globalThis.ResizeObserver === 'undefined') globalThis.ResizeObserver = NoResize as unknown as typeof ResizeObserver;
}

/** What this session's grant names: one the map draws, and one it does not. */
const PROVIDED: readonly CitadelRelayView[] = ['Avarok relay 1', 'Avarok relay 2'].map((label: string): CitadelRelayView => ({ label, region: 'EU-West', priority: 0, operator: 'citadel' }));

export interface ShownMap { agent: FakeMapAgent; api: FakeTurnServers; chats: { cid: bigint; username: string }[] }

export async function showMap(opts: Partial<MapAgentOptions> = {}): Promise<ShownMap> {
  const agent: FakeMapAgent = fakeMapAgent({ counts: true, now: Date.now, ...opts });
  const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
  const chats: ShownMap['chats'] = [];
  render(
    <TooltipProvider>
      <NetworkSettings relays={PROVIDED} rtts={new Map()} whyNone={null} api={api} map={{ cid: MAP_CID, agent, openChat: (p): void => { chats.push(p); } }} />
    </TooltipProvider>,
  );
  await screen.findByTestId('np-canvas');
  // React Flow draws the cards a commit after the canvas, all at once.
  await waitFor((): void => { if (cards().length === 0) throw new Error('the map has no cards yet'); });
  return { agent, api, chats };
}

/** Lets `ms` pass, with everything it sets off. */
export const pass = (ms: number): Promise<void> => act(async (): Promise<void> => { await new Promise((r) => setTimeout(r, ms)); });

const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.react-flow__node')];

/** The card of `kind` on the map whose name begins with `name`. */
export function card(name: string): HTMLElement {
  const found: HTMLElement | undefined = cards().find((n) => (n.getAttribute('aria-label') ?? '').startsWith(name));
  if (found === undefined) throw new Error(`no card is ${name}`);
  return found;
}
