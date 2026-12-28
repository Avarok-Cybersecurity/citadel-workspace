/**
 * Live, agent 0.15.30: a direct call listed no relay and nothing said why. The panel now says why
 * a session has no relays (from its last relay lookup, as the dialog reads it), and a path whose
 * attempt failed gives the agent's reason instead of a bare "No connection".
 *
 * The production pieces: the graph adapter, the panel view, the copy and the components. The relay
 * lookup's answer is recorded into the app's own log, as the lookup records it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PathPanel } from '../panel/PathPanel';
import { toGraph } from '@/lib/network-path/graph';
import { coordinateKey, type PathChoices, type TopologyGraph } from '@/lib/network-path/model';
import { relayAvailability, type RelayAvailability } from '@/lib/network-path/relay-availability';
import { relayLookups } from '@/lib/ice-servers/relay-lookups';
import { sampleDirectCallTopology } from '@/test/network-topology-sample-direct';
import { sampleTopology, SPEC } from '@/test/network-topology-sample';

afterEach(cleanup);

const NOW_MS: number = 1_700_000_000_000;
/** A session CID of its own, so nothing else recorded into the shared log reads here. */
const CID: bigint = 424242n;

function renderPanel(graph: TopologyGraph, peer: keyof typeof SPEC, relays: RelayAvailability | null): void {
  render(<PathPanel graph={graph} choices={new Map() as PathChoices} peerId={coordinateKey(SPEC[peer].p)} cls="media" onPeer={vi.fn()} onClass={vi.fn()} send={null} refusal={null} onDismissRefusal={vi.fn()} relays={relays} />);
}

describe('the panel says why a relay is missing or failed', () => {
  it('names a timed-out relay lookup on a direct call with no relays', () => {
    relayLookups.record(CID, { kind: 'unreachable', cause: 'timed_out', reason: 'request failed: no answer', atMs: NOW_MS - 60_000 });
    const graph: TopologyGraph = toGraph(sampleDirectCallTopology(1n, 0));
    renderPanel(graph, 'sam', relayAvailability(graph, relayLookups.get(CID), NOW_MS));
    const line: HTMLElement = screen.getByTestId('np-relays');
    expect(line.textContent).toBe('Relays unavailable: relay list could not be fetched (timed out 60 s ago)');
    expect(line).toHaveAttribute('role', 'status');
    expect(line.dataset.tone).toBe('missing');
  });

  it('says nothing about relays when there is nothing to say', () => {
    renderPanel(toGraph(sampleTopology(1n, 0)), 'sam', null);
    expect(screen.queryByTestId('np-relays')).toBeNull();
  });

  it('gives the agent\'s reason on a path whose attempt failed', () => {
    renderPanel(toGraph(sampleTopology(1n, 0)), 'priya', null);
    const figures: string[] = screen.getAllByTestId('np-row-figures').map((e: HTMLElement): string => e.textContent ?? '');
    expect(figures).toContain('No connection: no direct route between the two devices opened. Traffic goes another way, which is normal on mobile and company networks.');
    expect(figures.join(' ')).not.toContain('PunchFailed');
  });
});
