/** The rates Settings → Network shows, from the agent's per-link byte counters: true, or said to be unknown. */
import { describe, expect, it } from 'vitest';
import type { ByteCount } from 'citadel-internal-service-wasm-client';
import { sampleTopology, SPEC } from '@/test/network-topology-sample';
import { toGraph } from '../graph';
import { coordinateKey, type GraphNode, type TopologyGraph } from '../model';
import { HISTORY_MS, nodeTraffic, RATE_WINDOW_MS, sessionTraffic, withRate, withSample, type RateAt, type TrafficSample } from '../traffic';

type Counters = Readonly<Record<string, readonly [tx: number, rx: number]>>;
const graphAt = (at: number, counters: Counters, agentInstance: bigint = 7n): TopologyGraph =>
  toGraph(sampleTopology(BigInt(at), at, undefined, {
    agentInstance, bytes: Object.fromEntries(Object.entries(counters).map(([k, [tx, rx]]): [string, ByteCount] => [k, { tx: BigInt(tx), rx: BigInt(rx) }])),
  }));
const samplesOf = (...graphs: TopologyGraph[]): readonly TrafficSample[] =>
  graphs.reduce((s: readonly TrafficSample[], g: TopologyGraph): readonly TrafficSample[] => withSample(s, g), []);
const node = (g: TopologyGraph, name: string): GraphNode => g.nodes.get(coordinateKey(SPEC[name].p)) as GraphNode;

const BEFORE: TopologyGraph = graphAt(1_000, { 'me|srv': [0, 0], 'me|alex': [1_000, 5_000], 'txe|sam': [0, 0], 'srv|priya': [0, 0] });
const AFTER: TopologyGraph = graphAt(3_000, { 'me|srv': [25_000, 50_000], 'me|alex': [26_000, 255_000], 'txe|sam': [250_000, 500_000], 'srv|priya': [10_000, 20_000] });

describe('a link rate', () => {
  it('is bytes moved over the time between two snapshots, each way on its own', () => {
    expect(nodeTraffic(AFTER, samplesOf(BEFORE, AFTER), node(AFTER, 'alex'))).toEqual({ kind: 'rate', rate: { up: 100, down: 1_000 } });
  });

  it('is zero only when the counter was read twice and did not move', () => {
    const idle: TopologyGraph = graphAt(3_000, { 'me|alex': [1_000, 5_000] });
    expect(nodeTraffic(idle, samplesOf(BEFORE, idle), node(idle, 'alex'))).toEqual({ kind: 'rate', rate: { up: 0, down: 0 } });
  });

  it('is still being measured after one snapshot, after an agent restart, and after a counter that went back', () => {
    expect(nodeTraffic(BEFORE, samplesOf(BEFORE), node(BEFORE, 'alex'))).toEqual({ kind: 'measuring' });
    const restarted: TopologyGraph = graphAt(3_000, { 'me|alex': [9_000, 9_000] }, 8n);
    expect(nodeTraffic(restarted, samplesOf(BEFORE, restarted), node(restarted, 'alex'))).toEqual({ kind: 'measuring' });
    const reset: TopologyGraph = graphAt(3_000, { 'me|alex': [10, 6_000] });
    expect(nodeTraffic(reset, samplesOf(BEFORE, reset), node(reset, 'alex'))).toEqual({ kind: 'measuring' });
  });

  it('forgets what the window has passed, so a page hidden for a while measures afresh', () => {
    const later: TopologyGraph = graphAt(1_000 + RATE_WINDOW_MS + 1, { 'me|alex': [26_000, 255_000] });
    expect(nodeTraffic(later, samplesOf(BEFORE, later), node(later, 'alex'))).toEqual({ kind: 'measuring' });
  });

  it('is unknown for a link without a counter, and unreported by an agent that keeps none', () => {
    expect(nodeTraffic(AFTER, samplesOf(BEFORE, AFTER), node(AFTER, 'jordan'))).toEqual({ kind: 'uncounted' });
    const old: TopologyGraph = graphAt(3_000, {});
    expect(nodeTraffic(old, samplesOf(old), node(old, 'alex'))).toEqual({ kind: 'unreported' });
    expect(sessionTraffic(old, samplesOf(old))).toEqual({ kind: 'unreported' });
  });
});

describe('the totals', () => {
  it('count what the server relays to a peer once: it is inside the connection to the workspace', () => {
    // srv 100/200 + alex 100/1000 + sam over a relay 1000/2000; priya's 40/80 rides srv.
    expect(sessionTraffic(AFTER, samplesOf(BEFORE, AFTER))).toEqual({ kind: 'rate', rate: { up: 1_200, down: 3_200 } });
    expect(nodeTraffic(AFTER, samplesOf(BEFORE, AFTER), node(AFTER, 'me'))).toEqual(sessionTraffic(AFTER, samplesOf(BEFORE, AFTER)));
    expect(nodeTraffic(AFTER, samplesOf(BEFORE, AFTER), node(AFTER, 'srv'))).toEqual({ kind: 'rate', rate: { up: 100, down: 200 } });
  });

  it('give a relay what it carries to its peers', () => {
    expect(nodeTraffic(AFTER, samplesOf(BEFORE, AFTER), node(AFTER, 'txe'))).toEqual({ kind: 'rate', rate: { up: 1_000, down: 2_000 } });
  });

  it('wait for every counted link: a peer just connected leaves the total unknown, not low', () => {
    const joined: TopologyGraph = graphAt(3_000, { 'me|srv': [25_000, 50_000], 'me|alex': [26_000, 255_000], 'me|sam': [9, 9] });
    expect(sessionTraffic(joined, samplesOf(BEFORE, joined))).toEqual({ kind: 'measuring' });
  });
});

describe('the last minute', () => {
  it('holds each snapshot\'s true rate once, for a minute, and nothing for one it cannot tell', () => {
    const samples: readonly TrafficSample[] = samplesOf(BEFORE, AFTER);
    const one: readonly RateAt[] = withRate([], AFTER, samples);
    expect(one).toEqual([{ at: 3_000, up: 1_200, down: 3_200 }]);
    expect(withRate(one, AFTER, samples)).toBe(one);
    // A single snapshot has no rate yet, and an agent that counts nothing never has.
    expect(withRate([], BEFORE, samplesOf(BEFORE))).toEqual([]);
    const old: RateAt = { at: 3_000 - HISTORY_MS - 1, up: 9, down: 9 };
    expect(withRate([old, { ...old, at: 3_000 - HISTORY_MS }], AFTER, samples).map((r) => r.at)).toEqual([3_000 - HISTORY_MS, 3_000]);
  });
});
