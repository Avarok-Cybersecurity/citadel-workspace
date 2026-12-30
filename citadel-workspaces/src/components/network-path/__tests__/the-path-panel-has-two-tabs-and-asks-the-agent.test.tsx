/**
 * The panel beside the graph: two tabs a keyboard can move between, Auto/Manual, a warning with a
 * way back for a failing pin, and each row's action sending the request the agent acts on. The
 * panel never changes what it shows by itself: only a new selection does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { PathPanel } from '../panel/PathPanel';
import { toChoice, toGraph } from '@/lib/network-path/graph';
import { coordinateKey, type PathChoice, type PathChoices, type TrafficClass } from '@/lib/network-path/model';
import type { PathCommand } from '@/lib/network-path/selection';
import type { WireSelection } from '@/lib/network-path/wire';
import { DOWN, sampleLinks, samplePolicy, sampleSelection, sampleTopology, SAMPLE_CIDS, SPEC, type Link, type SampleExtras } from '@/test/network-topology-sample';
import type { TopologyGraph } from '@/lib/network-path/model';

afterEach(cleanup);

function Harness({ selections, links, extras, send, start = 'media' }: { selections: WireSelection[]; links?: Link[]; extras?: SampleExtras; send: ((c: PathCommand) => void) | null; start?: TrafficClass }): JSX.Element {
  const graph: TopologyGraph = toGraph(sampleTopology(1n, 0, links, extras));
  const choices: Map<string, Map<TrafficClass, PathChoice>> = new Map();
  for (const s of selections) { const { peerId, cls, choice } = toChoice(s); choices.set(peerId, (choices.get(peerId) ?? new Map()).set(cls, choice)); }
  const [cls, setCls] = useState<TrafficClass>(start);
  const [peer, setPeer] = useState<string>(coordinateKey(SPEC.sam.p));
  return <PathPanel graph={graph} choices={choices as PathChoices} peerId={peer} cls={cls} onPeer={setPeer} onClass={setCls} send={send} refusal={null} onDismissRefusal={vi.fn()} relays={null} />;
}

const base = (): WireSelection[] => [sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false), sampleSelection('sam', 'reliable', 'direct', [], false)];

describe('the class tabs', () => {
  it('open on the asked tab, with roving focus that arrows, Home and End move', async () => {
    render(<Harness selections={base()} send={vi.fn()} />);
    const media: HTMLElement = screen.getByRole('tab', { name: /Video\/Audio media/ });
    const msg: HTMLElement = screen.getByRole('tab', { name: /Messaging/ });
    expect(media).toHaveAttribute('aria-selected', 'true');
    expect(media.tabIndex).toBe(0);
    expect(msg.tabIndex).toBe(-1);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', media.id);
    media.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(msg).toHaveFocus();
    expect(msg).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('data-class', 'messaging');
    await userEvent.keyboard('{End}');
    expect(media).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(msg).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(media).toHaveFocus();
  });

  it('show each tab its own path in use: media our relay, messaging direct', async () => {
    render(<Harness selections={base()} send={vi.fn()} />);
    const inUse = (): string | null => screen.getAllByTestId('np-path-row').find((r) => r.dataset.inUse === 'true')?.querySelector('b')?.textContent ?? null;
    expect(inUse()).toBe('Our relays (VPS)');
    await userEvent.click(screen.getByRole('tab', { name: /Messaging/ }));
    expect(inUse()).toBe('Direct');
  });
});

describe('asking the agent', () => {
  it('"Use this path" pins that kind of path; "Pin this path" pins the one in use; Manual pins it too', async () => {
    const send = vi.fn<(c: PathCommand) => void>();
    const sam: bigint = SAMPLE_CIDS.sam;
    render(<Harness selections={base()} send={send} />);
    const row = (category: string): HTMLElement => screen.getAllByTestId('np-path-row').find((r) => r.querySelector('b')?.textContent === category) as HTMLElement;
    await userEvent.click(within(row('Direct')).getByRole('button', { name: 'Use this path' }));
    expect(send).toHaveBeenLastCalledWith({ kind: 'pin', peerCid: sam, cls: 'media', category: 'direct' });
    await userEvent.click(within(row('Our relays (VPS)')).getByRole('button', { name: /Pin this path/ }));
    expect(send).toHaveBeenLastCalledWith({ kind: 'pin', peerCid: sam, cls: 'media', category: 'owned_relay' });
    await userEvent.click(screen.getByRole('button', { name: 'Manual' }));
    expect(send).toHaveBeenCalledTimes(3);
    await userEvent.click(screen.getByRole('button', { name: 'Auto' }));
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('a failing pin shows the agent\'s warning, and one press goes back to automatic', async () => {
    const send = vi.fn<(c: PathCommand) => void>();
    const links: Link[] = sampleLinks().map((l): Link => (l[0] === 'me' && l[1] === 'sam' ? [l[0], l[1], DOWN, { ...l[3], state: 'failed' }] : l));
    render(<Harness selections={[sampleSelection('sam', 'reliable', 'direct', [], true, 'pinned_path_failing')]} links={links} send={send} start="messaging" />);
    expect(screen.getByRole('button', { name: 'Manual' })).toHaveAttribute('aria-pressed', 'true');
    const alert: HTMLElement = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The route you chose is failing. Messaging to Sam may not get through.');
    expect(screen.getByTestId('np-mode-rule')).toHaveTextContent('Manual: uses the route you chose.');
    expect(screen.queryByTestId('chosen-route')).toBeNull();
    const pinned: HTMLElement = screen.getAllByTestId('np-path-row').find((r) => r.dataset.pinned === 'true') as HTMLElement;
    expect(within(pinned).queryByRole('button')).toBeNull();
    await userEvent.click(within(alert).getByRole('button', { name: 'Back to automatic' }));
    expect(send).toHaveBeenCalledWith({ kind: 'unpin', peerCid: SAMPLE_CIDS.sam, cls: 'messaging' });
  });

  it('a pin that was left says so once, without the warning of the seconds before', () => {
    const left = { ...sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], true, 'pinned_path_failing', 'failed'), pinned_path: 'direct', overridden: true } as const;
    render(<Harness selections={[left]} send={vi.fn()} />);
    expect(screen.getByTestId('chosen-route')).toHaveTextContent('Your chosen route stopped working. Using the best one until it is back.');
    expect(screen.queryByRole('alert')).toBeNull();
    const chosen: HTMLElement[] = screen.getAllByTestId('np-path-row').filter((r) => r.dataset.pinned === 'true');
    expect(chosen.map((r) => r.querySelector('b')?.textContent)).toEqual(['Direct']);
    expect(chosen[0]).toHaveTextContent('chosen by you');
  });

  it('marks exactly the figures the agent says breach the floor, on the path in use, and states the floor', () => {
    const extras: SampleExtras = { policy: samplePolicy(), breaches: { sam: [{ traffic_class: 'unreliable', breaches: { rtt: false, loss: true, jitter: true } }] } };
    render(<Harness selections={base()} extras={extras} send={vi.fn()} />);
    const below: HTMLElement[] = screen.getAllByTestId('np-path-row').filter((r) => r.dataset.status === 'floor');
    expect(below).toHaveLength(1);
    expect(below[0]).toHaveTextContent('Below quality floor: loss 0.9%, jitter 12 ms');
    const marked: (string | null)[] = [...within(below[0]).getByTestId('np-row-figures').querySelectorAll('[data-breach="true"]')].map((e) => e.textContent);
    expect(marked).toEqual(['12 ms jitter', '0.9% loss']);
    expect(screen.getByTestId('np-health')).toHaveTextContent('Below quality floor: loss 0.9%, jitter 12 ms');
    expect(screen.getByTestId('np-floor')).toHaveTextContent('round trip up to 300 ms · loss up to 2% · jitter up to 30 ms');
    expect(screen.getByRole('heading', { name: 'Paths, best first' })).toBeInTheDocument();
    expect(screen.getAllByTestId('np-path-row')[0].querySelector('b')?.textContent).toBe('Direct');
    expect(screen.getByTestId('np-order')).toHaveTextContent('then Cloudflare TURN, then Volunteer.');
  });

  it('with no policy, shows no floor line and the agent\'s order under its own heading', () => {
    render(<Harness selections={base()} send={vi.fn()} />);
    expect(screen.queryByTestId('np-floor')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Paths the agent reports' })).toBeInTheDocument();
  });

  it('offers no controls while nothing can be asked', () => {
    render(<Harness selections={base()} send={null} />);
    for (const b of screen.getAllByRole('button', { name: /this path|Auto|Manual/ })) expect(b).toBeDisabled();
  });

  it('switches peers, keeping the tab', async () => {
    render(<Harness selections={base()} send={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /Priya/ }));
    expect(screen.getByRole('button', { name: /Priya/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('tab', { name: /Video\/Audio media/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('np-summary')).toHaveTextContent('No video/audio media path to Priya has been reported yet.');
  });
});
