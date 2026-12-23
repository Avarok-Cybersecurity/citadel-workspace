/**
 * Found live: the workspace server's card said "NAT unknown" beside a working WebSocket to it, and
 * a peer's said "Open". Every tag now says how the node is reached: a server or relay this device
 * dials is a public endpoint over the transport its link uses; a device shows the NAT its attempts
 * measured, "Not reported yet" (with why) when none did.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toGraph } from '../graph';
import { NAT_COPY, reachCopy } from '../copy';
import { coordinateKey, type GraphNode, type TopologyGraph } from '../model';
import { sampleLinks, sampleTopology, SPEC, type Link } from '@/test/network-topology-sample';

const nodeOf = (g: TopologyGraph, key: keyof typeof SPEC): GraphNode => {
  const n: GraphNode | undefined = g.nodes.get(coordinateKey(SPEC[key].p));
  if (n === undefined) throw new Error(`sample has no ${String(key)}`);
  return n;
};

describe('how each node is reached', () => {
  it('names the workspace server a public endpoint over its link\'s transport, not an unknown NAT', () => {
    const g: TopologyGraph = toGraph(sampleTopology(1n, 1_000));
    const srv: GraphNode = nodeOf(g, 'srv');
    expect(srv.nat_behaviour).toBe('unknown');
    expect(srv.reach).toEqual({ kind: 'public_endpoint', transport: 'c2s_web_socket' });
    expect(reachCopy(srv).label).toBe('Public endpoint');
    expect(reachCopy(srv).detail).toContain('Reached over WebSocket');
  });

  it('names a relay a public endpoint too, over its TURN link', () => {
    const g: TopologyGraph = toGraph(sampleTopology(1n, 1_000));
    expect(nodeOf(g, 'txe').reach).toEqual({ kind: 'public_endpoint', transport: 'turn_udp' });
    expect(reachCopy(nodeOf(g, 'turn')).label).toBe('Public endpoint');
  });

  it('says when no link to a server is drawn, rather than inventing a transport', () => {
    const links: Link[] = sampleLinks().filter(([from, to]) => !(from === 'me' && to === 'srv'));
    const g: TopologyGraph = toGraph(sampleTopology(1n, 1_000, links));
    expect(nodeOf(g, 'srv').reach).toEqual({ kind: 'public_endpoint', transport: null });
    expect(reachCopy(nodeOf(g, 'srv')).detail).toContain('No connection to it is drawn yet');
  });

  it('shows a device\'s measured NAT, and "Not reported yet" with why when none was measured', () => {
    const g: TopologyGraph = toGraph(sampleTopology(1n, 1_000));
    expect(reachCopy(nodeOf(g, 'me')).label).toBe('Cone NAT');
    expect(reachCopy(nodeOf(g, 'sam')).label).toBe('Symmetric NAT');
    const unknownMe: GraphNode = { ...nodeOf(g, 'me'), reach: { kind: 'nat', nat: 'unknown' } };
    const unknownPeer: GraphNode = { ...nodeOf(g, 'alex'), reach: { kind: 'nat', nat: 'unknown' } };
    expect(reachCopy(unknownMe)).toMatchObject({ label: 'Not reported yet', detail: expect.stringContaining('this device\'s connection attempts') });
    expect(reachCopy(unknownPeer).detail).toContain('could not identify its NAT');
    expect(reachCopy(nodeOf(g, 'srv')).label).not.toMatch(/unknown|not reported/i);
  });

  it('has a label for every NAT the agent can send, read from the generated binding', () => {
    const binding: string = readFileSync(resolve(__dirname, '../../../../../citadel-internal-service/typescript-client/src/types/NatBehaviour.ts'), 'utf8');
    const union: RegExpMatchArray | null = binding.match(/export type NatBehaviour = ([^;]+);/);
    if (union === null) throw new Error('the NatBehaviour binding changed shape');
    const variants: string[] = [...union[1].matchAll(/"([a-z_]+)"/g)].map((m: RegExpMatchArray): string => m[1]);
    expect(variants.length).toBeGreaterThan(0);
    expect(Object.keys(NAT_COPY).sort()).toEqual([...variants].sort());
    for (const v of variants) expect(NAT_COPY[v as keyof typeof NAT_COPY].label).not.toBe('');
    expect(NAT_COPY.public.label).not.toBe('Open');
  });
});
