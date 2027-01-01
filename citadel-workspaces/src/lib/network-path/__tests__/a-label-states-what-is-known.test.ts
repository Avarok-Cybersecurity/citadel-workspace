/**
 * What the path panel says of a relayed route: the whole route's figures, not a sum that one unread
 * hop turns into nothing; the figure that broke the quality floor; and how this device reaches the
 * relay only where the agent knows it.
 */
import { describe, expect, it } from 'vitest';
import type { LinkWeight } from 'citadel-internal-service-wasm-client';
import { transportLine } from '../copy';
import { breachLine } from '../floor';
import { toChoice, toGraph } from '../graph';
import { panelView, type PanelView, type PathRowView } from '../selection';
import { summaryLine } from '../summary';
import { connections } from '../connections';
import { coordinateKey, type GraphEdge, type PathChoices, type TopologyGraph } from '../model';
import { sampleLinks, samplePolicy, sampleSelection, sampleTopology, SPEC, W, type Link, type SampleExtras } from '@/test/network-topology-sample';

const SAM: string = coordinateKey(SPEC.sam.p);
/** A hop the agent has no reading of: it states what the hop costs and nothing else. */
const UNREAD: LinkWeight = { cost: { class: 'operated', policy_cost_weight: 0 }, samples: 0, age_ms: 0, source: 'derived', rank: null };

/** Sam through relay 1 as the agent draws it: the first hop carries the route's figures, the second none. */
const asTheAgent = (first: Partial<Link[3]> = {}, second: Partial<Link[3]> = {}, alexToo: boolean = false): Link[] =>
  sampleLinks().filter((l: Link): boolean => alexToo || l[1] !== 'alex').map((l: Link): Link => {
    if (l[0] === 'me' && l[1] === 'txe') return [l[0], l[1], W(420, 8, 0.4, 9000, 'operated'), { ...l[3], routes: l[3].routes.filter((r) => alexToo || r[1] === 'sam'), ...first }];
    return l[0] === 'txe' && l[1] === 'sam' ? [l[0], l[1], UNREAD, { ...l[3], ...second }] : l;
  });

function world(links: Link[], extras: SampleExtras = {}): { graph: TopologyGraph; choices: PathChoices; view: PanelView; used: PathRowView } {
  const graph: TopologyGraph = toGraph(sampleTopology(1n, 0, links, extras));
  const { peerId, cls, choice } = toChoice(sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false));
  const choices: PathChoices = new Map([[peerId, new Map([[cls, choice]])]]);
  const view: PanelView = panelView(graph, choices, SAM, 'media');
  const used: PathRowView | undefined = view.rows.find((r: PathRowView): boolean => r.inUse);
  if (used === undefined) throw new Error('the sample has no path in use');
  return { graph, choices, view, used };
}

describe('the whole route has figures', () => {
  it('takes them from the peer, where the agent states them, wherever the path is shown', () => {
    const { graph, choices, view, used } = world(asTheAgent({}, {}, true), { measured: { sam: W(97, 5, 0.1, 8000, 'operated') } });
    expect(used.metrics).toMatchObject({ rttMs: 97, jitterMs: 5 });
    expect(view.inUse?.metrics.rttMs).toBe(97);
    expect(connections(graph, choices).find((c) => c.node.id === SAM)?.rttMs).toBe(97);
  });

  it("reads an older agent's off the first hop, which carries the route's own", () => {
    const { view, used } = world(asTheAgent());
    expect(used.metrics).toMatchObject({ rttMs: 420, jitterMs: 8 });
    expect(view.inUse === null ? '' : summaryLine('media', 'Sam', view.inUse)).toContain('· 420 ms ·');
  });

  it("claims none where an older agent's first hop is shared, and its figures may be another peer's", () => {
    expect(world(asTheAgent({}, {}, true)).used.metrics.rttMs).toBeNull();
  });
});

describe('below the quality floor, the figure that broke it is said', () => {
  const breaches: SampleExtras['breaches'] = { sam: [{ traffic_class: 'unreliable' as const, breaches: { rtt: true, loss: false, jitter: false } }] };

  it('on the row and in the summary', () => {
    const { view, used } = world(asTheAgent(), { policy: samplePolicy(), breaches });
    expect(used).toMatchObject({ status: 'floor', breach: 'round trip 420 ms' });
    expect(view.inUseBreach).toBe('round trip 420 ms');
  });

  it('by the limit it passed, where the figure itself is not known', () => {
    expect(world(asTheAgent({}, {}, true), { policy: samplePolicy(), breaches }).used.breach).toBe('round trip over 300 ms');
  });

  it('names each figure, and nothing without a breach', () => {
    const metrics: Pick<PathRowView['metrics'], 'rttMs' | 'jitterMs' | 'lossPct'> = { rttMs: 420, jitterMs: 45, lossPct: 3.14 };
    expect(breachLine({ rtt: true, loss: true, jitter: true }, metrics, null)).toBe('round trip 420 ms, loss 3.1%, jitter 45 ms');
    expect(breachLine({ rtt: false, loss: false, jitter: false }, metrics, null)).toBeNull();
    expect(breachLine(null, metrics, null)).toBeNull();
  });
});

describe('how the relay is reached', () => {
  const near = (edges: readonly GraphEdge[]): string => transportLine(edges);
  const line = (links: Link[]): string => near(world(links).view.inUse?.edges ?? []);

  it('names each leg the agent knows', () => {
    expect(line(asTheAgent({ transport: 'turns_tls' }, { transport: 'web_rtc_data_channel' }))).toBe('TURNS (TLS) + WebRTC');
    expect(line(asTheAgent({}, { transport_known: false }))).toBe('TURN-UDP');
  });

  it("says only that there is a relay for an older agent, which called every one TURN-UDP", () => {
    const old: Link[] = asTheAgent({ transport_known: null }, { transport_known: null });
    expect(line(old)).toBe('through a relay');
    const inUse: PanelView['inUse'] = world(old).view.inUse;
    expect(inUse === null ? '' : summaryLine('media', 'Sam', inUse)).toContain('· through a relay ·');
  });

  it("calls a relay whose owner is not known a relay, never the peer's", () => {
    const topology: ReturnType<typeof sampleTopology> = sampleTopology(1n, 0, asTheAgent());
    const relay: ReturnType<typeof sampleTopology>['nodes'][number] | undefined = topology.nodes.find((n) => n.label === 'Avarok relay 1');
    if (relay === undefined) throw new Error('the sample has no relay 1');
    relay.label = "The peer's relay";
    expect([...toGraph(topology).nodes.values()].map((n) => n.label)).toContain('A relay');
  });
});
