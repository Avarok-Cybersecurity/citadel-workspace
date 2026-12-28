import { describe, expect, it } from 'vitest';
import { toChoice, toGraph } from '../graph';
import { commandFor, panelView, peerNodeId, selectablePeers, type PanelView } from '../selection';
import { DOWN, sampleLinks, samplePolicy, sampleSelection, sampleTopology, SAMPLE_CIDS, SPEC, W, type Link, type SampleExtras } from '@/test/network-topology-sample';
import { coordinateKey, type PathChoice, type PathChoices, type TopologyGraph, type TrafficClass } from '../model';
import type { WireSelection } from '../wire';
import type { PathRowView } from '../selection';

const id = (name: string): string => coordinateKey(SPEC[name].p);
const SAM: bigint = SAMPLE_CIDS.sam;

function world(selections: WireSelection[], links: Link[] = sampleLinks(), extras: SampleExtras = {}): { graph: TopologyGraph; choices: PathChoices } {
  const graph: TopologyGraph = toGraph(sampleTopology(1n, 0, links, extras));
  const choices: Map<string, Map<TrafficClass, PathChoice>> = new Map();
  for (const s of selections) {
    const { peerId, cls, choice } = toChoice(s);
    choices.set(peerId, (choices.get(peerId) ?? new Map()).set(cls, choice));
  }
  return { graph, choices };
}

const withLink = (from: string, to: string, change: (l: Link) => Link): Link[] => sampleLinks().map((l) => (l[0] === from && l[1] === to ? change(l) : l));
const failed = (l: Link): Link => [l[0], l[1], DOWN, { ...l[3], state: 'failed' }];

describe('panelView', () => {
  it('orders each tab by its class\'s policy, ties in the agent\'s route order, and states the floor', () => {
    const sel: WireSelection[] = [sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false)];
    const { graph, choices } = world(sel, sampleLinks(), { policy: samplePolicy() });
    const media: PanelView = panelView(graph, choices, id('sam'), 'media');
    expect(media.rows.map((r) => r.category)).toEqual(['direct', 'owned_relay', 'cloudflare_turn', 'server_relay']);
    expect(media.ranked).toBe(true);
    expect(media.floor).toEqual({ max_rtt_ms: 300, max_loss_pct: 2, max_jitter_ms: 30 });
    expect(panelView(graph, choices, id('priya'), 'messaging').rows.map((r) => r.category)).toEqual(['direct', 'volunteer', 'owned_relay', 'server_relay']);
    expect(panelView(graph, choices, id('priya'), 'media').rows.map((r) => r.category)).toEqual(['direct', 'owned_relay', 'volunteer', 'server_relay']);
  });

  it('lists our relays above the workspace server for media, even when the server is far faster', () => {
    const fastServer: Link[] = withLink('srv', 'sam', (l: Link): Link => [l[0], l[1], W(5, 1, 0, 50_000, 'server_metered'), l[3]]);
    const { graph, choices } = world([], fastServer, { policy: samplePolicy() });
    const rows: string[] = panelView(graph, choices, id('sam'), 'media').rows.map((r) => r.category);
    expect(rows.indexOf('owned_relay')).toBeLessThan(rows.indexOf('server_relay'));
    expect(rows.indexOf('cloudflare_turn')).toBeLessThan(rows.indexOf('server_relay'));
    expect(rows[rows.length - 1]).toBe('server_relay');
  });

  it('with no policy, keeps the agent\'s route order and states no floor', () => {
    const { graph, choices } = world([]);
    const v: PanelView = panelView(graph, choices, id('sam'), 'media');
    expect(v.ranked).toBe(false);
    expect(v.floor).toBeNull();
  });

  it('lists the agent\'s routes to the peer in the agent\'s order, never re-ranked, each named by kind', () => {
    const { graph, choices } = world([]);
    expect(panelView(graph, choices, id('sam'), 'media').rows.map((r) => r.category)).toEqual(['direct', 'owned_relay', 'cloudflare_turn', 'server_relay']);
    expect(panelView(graph, choices, id('priya'), 'media').rows.map((r) => r.category)).toEqual(['direct', 'volunteer', 'owned_relay', 'server_relay']);
  });

  it('marks the path the agent reported as in use, with end-to-end figures', () => {
    const { graph, choices } = world([sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false)]);
    const v: PanelView = panelView(graph, choices, id('sam'), 'media');
    expect(v.mode).toBe('auto');
    const used: PathRowView[] = v.rows.filter((r) => r.inUse);
    expect(used).toHaveLength(1);
    expect(used[0]).toMatchObject({ category: 'owned_relay', status: 'ok', action: 'pin', pinned: false });
    expect(used[0].metrics).toMatchObject({ rttMs: 84, jitterMs: 12, throughputKbps: 12000, cost: 'operated' });
    expect(used[0].metrics.lossPct).toBeCloseTo(0.9, 1);
    expect(v.rows.filter((r) => !r.inUse).every((r) => r.action === 'use')).toBe(true);
  });

  it('shows each tab its own path in use', () => {
    const { graph, choices } = world([sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false), sampleSelection('sam', 'reliable', 'direct', [], false)]);
    expect(panelView(graph, choices, id('sam'), 'media').rows.find((r) => r.inUse)?.category).toBe('owned_relay');
    expect(panelView(graph, choices, id('sam'), 'messaging').rows.find((r) => r.inUse)?.category).toBe('direct');
  });

  it('with no selection yet, shows nothing in use and stays in Auto', () => {
    const { graph, choices } = world([]);
    const v: PanelView = panelView(graph, choices, id('sam'), 'media');
    expect(v.inUse).toBeNull();
    expect(v.mode).toBe('auto');
    expect(v.rows.some((r) => r.inUse)).toBe(false);
  });

  it('leaves a figure no hop measured unknown, never zero', () => {
    const links: Link[] = withLink('txe', 'sam', ([f, t, w, a]) => [f, t, { ...w, jitter_ms: null }, a]);
    const { graph, choices } = world([], links);
    const relay: PathRowView | undefined = panelView(graph, choices, id('sam'), 'media').rows.find((r) => r.category === 'owned_relay');
    expect(relay?.metrics.jitterMs).toBeNull();
    expect(relay?.metrics.rttMs).toBe(84);
  });

  it('marks the path in use below the floor exactly where the agent says it breaches, for that class only', () => {
    const sel: WireSelection[] = [sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false), sampleSelection('sam', 'reliable', 'direct', [], false)];
    const sam: { graph: TopologyGraph; choices: PathChoices } = world(sel, sampleLinks(), {
      policy: samplePolicy(), breaches: { sam: [{ traffic_class: 'unreliable', breaches: { rtt: false, loss: true, jitter: true } }] },
    });
    const media: PanelView = panelView(sam.graph, sam.choices, id('sam'), 'media');
    expect(media.rows.find((r) => r.inUse)).toMatchObject({ status: 'floor', breaches: { rtt: false, loss: true, jitter: true } });
    expect(media.rows.filter((r) => !r.inUse).every((r) => r.breaches === null && r.status !== 'floor')).toBe(true);
    expect(media.inUseStatus).toBe('floor');
    expect(panelView(sam.graph, sam.choices, id('sam'), 'messaging').rows.find((r) => r.inUse)).toMatchObject({ status: 'ok', breaches: null });
  });

  it('never infers a floor breach from a degraded hop: only the agent\'s breaches mark one', () => {
    const links: Link[] = withLink('txe', 'sam', ([f, t, w, a]) => [f, t, w, { ...a, state: 'degraded' }]);
    const sam: { graph: TopologyGraph; choices: PathChoices } = world([sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false)], links);
    expect(panelView(sam.graph, sam.choices, id('sam'), 'media').rows.some((r) => r.status === 'floor')).toBe(false);
  });

  it('marks a direct path that did not open, where a volunteer carries the traffic, as not available here, and one being set up as a candidate', () => {
    const { graph, choices } = world([]);
    const rows: readonly PathRowView[] = panelView(graph, choices, id('priya'), 'messaging').rows;
    expect(rows.find((r) => r.category === 'direct')).toMatchObject({ status: 'detour', down: true });
    expect(rows.find((r) => r.category === 'owned_relay')).toMatchObject({ status: 'candidate', down: true });
    expect(rows.find((r) => r.category === 'volunteer')).toMatchObject({ status: 'ok', down: false });
  });

  it('shows a pin as Manual with no action on the pinned row, and carries the agent\'s warning', () => {
    const links: Link[] = withLink('me', 'sam', failed);
    const { graph, choices } = world([sampleSelection('sam', 'reliable', 'direct', [], true, 'pinned_path_failing')], links);
    const v: PanelView = panelView(graph, choices, id('sam'), 'messaging');
    expect(v.mode).toBe('manual');
    expect(v.warning).toBe('pinned_path_failing');
    expect(v.rows.find((r) => r.pinned)).toMatchObject({ category: 'direct', inUse: true, action: null, status: 'failed' });
  });

  it('warns only when the agent does', () => {
    const quiet: { graph: TopologyGraph; choices: PathChoices } = world([sampleSelection('sam', 'reliable', 'direct', [], true)], withLink('me', 'sam', failed));
    expect(panelView(quiet.graph, quiet.choices, id('sam'), 'messaging').warning).toBeNull();
  });

  it('offers no action on another route of the kind already in use: a pin names a kind, not a route', () => {
    // A second of our relays reaches Sam too: two routes of one kind.
    const links: Link[] = [
      ...sampleLinks().map((l): Link => (l[0] === 'me' && l[1] === 'txu' ? [l[0], l[1], l[2], { ...l[3], state: 'active', routes: [...l[3].routes, [11, 'sam', 1, 2]] }] : l)),
      ['txu', 'sam', W(60, 6, 0.3, 9000, 'operated'), { transport: 'turn_udp', path_kind: 'turn', state: 'standby', in_use_by: [], routes: [[11, 'sam', 2, 2]] }],
    ];
    const { graph, choices } = world([sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false)], links);
    const rows: readonly PathRowView[] = panelView(graph, choices, id('sam'), 'media').rows;
    expect(rows.filter((r) => r.category === 'owned_relay')).toHaveLength(2);
    expect(rows.find((r) => r.inUse)?.action).toBe('pin');
    expect(rows.find((r) => !r.inUse && r.category === 'owned_relay')?.action).toBeNull();
    expect(rows.filter((r) => r.category !== 'owned_relay').every((r) => r.action === 'use')).toBe(true);
  });

  it('shows a path the agent uses that it named no route for, drawn along its nodes', () => {
    const links: Link[] = sampleLinks().map((l): Link => [l[0], l[1], l[2], { ...l[3], routes: [] }]);
    const { graph, choices } = world([sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false)], links);
    const v: PanelView = panelView(graph, choices, id('sam'), 'media');
    expect(v.rows).toHaveLength(1);
    expect(v.rows[0]).toMatchObject({ inUse: true, category: 'owned_relay' });
    expect(v.rows[0].hops.map((n) => n.label)).toEqual(['This Mac', 'Avarok relay 1', 'Sam']);
  });

  it('keeps the classes apart: a messaging pin leaves media in Auto', () => {
    const { graph, choices } = world([sampleSelection('sam', 'reliable', 'direct', [], true), sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false)]);
    expect(panelView(graph, choices, id('sam'), 'messaging').mode).toBe('manual');
    expect(panelView(graph, choices, id('sam'), 'media').mode).toBe('auto');
  });
});

describe('commandFor', () => {
  const { graph, choices } = world([sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false)]);
  const auto: PanelView = panelView(graph, choices, id('sam'), 'media');

  it('"Use this path" pins that kind of path', () => {
    const direct: PathRowView | undefined = auto.rows.find((r) => r.category === 'direct');
    if (!direct) throw new Error('no direct row');
    expect(commandFor(auto, SAM, 'media', { row: direct })).toEqual({ kind: 'pin', peerCid: SAM, cls: 'media', category: 'direct' });
  });

  it('Manual pins the kind in use; Auto again unpins; choosing the current mode sends nothing', () => {
    expect(commandFor(auto, SAM, 'media', { mode: 'manual' })).toEqual({ kind: 'pin', peerCid: SAM, cls: 'media', category: 'owned_relay' });
    expect(commandFor(auto, SAM, 'media', { mode: 'auto' })).toBeNull();
    const pinned: { graph: TopologyGraph; choices: PathChoices } = world([sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], true)]);
    const manual: PanelView = panelView(pinned.graph, pinned.choices, id('sam'), 'media');
    expect(commandFor(manual, SAM, 'media', { mode: 'auto' })).toEqual({ kind: 'unpin', peerCid: SAM, cls: 'media' });
    expect(commandFor(manual, SAM, 'media', { row: manual.rows.find((r) => r.pinned)! })).toBeNull();
  });

  it('cannot go Manual with no path in use', () => {
    const none: { graph: TopologyGraph; choices: PathChoices } = world([]);
    expect(commandFor(panelView(none.graph, none.choices, id('sam'), 'media'), SAM, 'media', { mode: 'manual' })).toBeNull();
  });
});

describe('peers', () => {
  it('finds a peer by bigint CID and lists the selectable peers top to bottom', () => {
    const { graph } = world([]);
    expect(peerNodeId(graph, SAMPLE_CIDS.sam)).toBe(id('sam'));
    expect(peerNodeId(graph, 999n)).toBeNull();
    expect(selectablePeers(graph).map((n) => n.label)).toEqual(['Alex', 'Sam', 'Priya']);
  });
});
