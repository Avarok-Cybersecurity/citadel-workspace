/**
 * Found live: "Relays unavailable: none listed, and this window has not asked the workspace for
 * them." Only PeerConnect and calls ever asked, so a window that opened neither (a follower tab, a
 * phone, a connection the agent redialled itself) could never say why. The dialog now asks while the
 * agent lists no relay, and only then.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NetworkPathDialog } from '../NetworkPathDialog';
import type { NetworkPathAgent } from '@/lib/network-path/commands';
import type { WireTopology } from '@/lib/network-path/wire';
import { networkPathStore } from '@/lib/network-path/session-network';
import { relayLookups } from '@/lib/ice-servers/relay-lookups';
import { sampleLinks, sampleTopology, SAMPLE_CIDS, type Link } from '@/test/network-topology-sample';

class NoResize { observe(): void { /* jsdom lays nothing out */ } unobserve(): void { /* nothing observed */ } disconnect(): void { /* nothing observed */ } }
beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') globalThis.ResizeObserver = NoResize as unknown as typeof ResizeObserver;
});
afterEach(() => { cleanup(); networkPathStore.forget(SAMPLE_CIDS.me); });

const RELAYS: ReadonlySet<string> = new Set(['txe', 'txu', 'turn']);
/** The sample without its relays, links to or from them dropped: what the owner's agent listed. */
const noRelayLinks = (): Link[] => sampleLinks().filter(([from, to]) => !RELAYS.has(from) && !RELAYS.has(to));

type RecordingAgent = NetworkPathAgent & { askRelays: ReturnType<typeof vi.fn> };

function agentThatRecords(cid: bigint, count: number): RecordingAgent {
  return {
    follow: () => () => undefined, refresh: async () => undefined,
    send: vi.fn(async () => undefined),
    askRelays: vi.fn(async (asked: bigint): Promise<void> => { relayLookups.record(asked, { kind: 'given', count, atMs: Date.now() }); }),
  };
}

function open(agent: NetworkPathAgent): void {
  render(<NetworkPathDialog open onOpenChange={() => undefined} sessionCid={SAMPLE_CIDS.me} peerCid={SAMPLE_CIDS.alex} initialClass="messaging" agent={agent} />);
}

describe('the relays notice', () => {
  it('asks the workspace when the agent lists no relay, and says what it answered', async () => {
    const withoutRelays: WireTopology = sampleTopology(1n, Date.now(), noRelayLinks());
    withoutRelays.nodes = withoutRelays.nodes.filter((n) => n.kind !== 'transformer' && n.kind !== 'turn_relay');
    networkPathStore.ingestTopology(SAMPLE_CIDS.me, withoutRelays);
    const agent: RecordingAgent = agentThatRecords(SAMPLE_CIDS.me, 3);
    open(agent);
    await waitFor(() => expect(agent.askRelays).toHaveBeenCalledWith(SAMPLE_CIDS.me));
    expect(agent.askRelays).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/the workspace gave 3 relays .* but the agent lists none/)).toBeInTheDocument();
    expect(screen.queryByText(/has not asked/)).toBeNull();
  });

  it('asks nothing while the agent lists relays', async () => {
    networkPathStore.ingestTopology(SAMPLE_CIDS.me, sampleTopology(1n, Date.now()));
    const agent: RecordingAgent = agentThatRecords(SAMPLE_CIDS.me, 3);
    open(agent);
    await screen.findByTestId('network-path-dialog');
    expect(agent.askRelays).not.toHaveBeenCalled();
  });
});
