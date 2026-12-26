/**
 * The agent refuses pins no path can honour (media on the server relay, any volunteer path). The
 * reason shows on the row that asked, and the class stays in Auto: only a selection changes it.
 * The stand-in is the agent port (the socket to a real agent, which a unit test has none of); the
 * hook, the panel and the selection logic are the production ones.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PathPanel } from '../panel/PathPanel';
import { usePathCommands } from '../use-path-commands';
import { toChoice, toGraph } from '@/lib/network-path/graph';
import { coordinateKey, type PathChoice, type PathChoices, type TrafficClass } from '@/lib/network-path/model';
import type { NetworkPathAgent } from '@/lib/network-path/commands';
import { sampleSelection, sampleTopology, SAMPLE_CIDS, SPEC } from '@/test/network-topology-sample';
import type { TopologyGraph } from '@/lib/network-path/model';

afterEach(cleanup);

function Harness({ agent }: { agent: NetworkPathAgent }): JSX.Element {
  const graph: TopologyGraph = toGraph(sampleTopology(1n, 0));
  const { peerId, cls, choice } = toChoice(sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false));
  const choices: Map<string, Map<TrafficClass, PathChoice>> = new Map([[peerId, new Map([[cls, choice]])]]);
  const { send, refusal, dismissRefusal } = usePathCommands(agent, SAMPLE_CIDS.me, graph);
  return <PathPanel graph={graph} choices={choices as PathChoices} peerId={coordinateKey(SPEC.sam.p)} cls="media" onPeer={vi.fn()} onClass={vi.fn()} send={send} refusal={refusal} onDismissRefusal={dismissRefusal} relays={null} />;
}

const row = (category: string): HTMLElement => screen.getAllByTestId('np-path-row').find((r) => r.querySelector('b')?.textContent === category) as HTMLElement;

describe('a refused pin', () => {
  it('is said on the row that asked, and leaves the class in Auto', async () => {
    const agent: NetworkPathAgent = { follow: () => () => undefined, refresh: async () => undefined, askRelays: async () => undefined, send: vi.fn(async () => { throw new Error('media cannot be pinned to the server relay'); }) };
    render(<Harness agent={agent} />);
    await userEvent.click(within(row('Server relay')).getByRole('button', { name: 'Use this path' }));
    expect(await within(row('Server relay')).findByRole('alert')).toHaveTextContent('media cannot be pinned to the server relay. The path stays in Auto');
    expect(screen.getAllByTestId('np-row-refusal')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(row('Server relay')).getByRole('button', { name: 'OK' }));
    expect(screen.queryByTestId('np-row-refusal')).toBeNull();
  });

  it('clears when anything is asked again', async () => {
    let refuse: boolean = true;
    const agent: NetworkPathAgent = { follow: () => () => undefined, refresh: async () => undefined, askRelays: async () => undefined, send: vi.fn(async () => { if (refuse) throw new Error('no'); }) };
    render(<Harness agent={agent} />);
    await userEvent.click(within(row('Server relay')).getByRole('button', { name: 'Use this path' }));
    await screen.findByTestId('np-row-refusal');
    refuse = false;
    await userEvent.click(within(row('Direct')).getByRole('button', { name: 'Use this path' }));
    expect(screen.queryByTestId('np-row-refusal')).toBeNull();
  });
});
