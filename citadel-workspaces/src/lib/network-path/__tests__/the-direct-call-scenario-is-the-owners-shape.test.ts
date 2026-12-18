/**
 * The harness's direct-call scenario (scenarios-network-path.jsx) reproduces the owner's live dialog:
 * this device, the peer and the workspace server only, the peer reached directly. If the sample drifts
 * from that shape, the minimap check it feeds no longer reproduces the overlap it was written for.
 */
import { describe, expect, it } from 'vitest';
import type { PathSelection } from 'citadel-internal-service-wasm-client';
import { toGraph } from '../graph';
import type { GraphNode, TopologyGraph } from '../model';
import { directCallSelections, sampleDirectCallTopology } from '@/test/network-topology-sample-direct';
import { SPEC } from '@/test/network-topology-sample';

describe('the direct-call scenario is the owner\'s shape', () => {
  it('holds this device, the peer and the workspace server, nothing else', () => {
    const g: TopologyGraph = toGraph(sampleDirectCallTopology(1n, 0));
    const labels: string[] = [...g.nodes.values()].map((n: GraphNode): string => n.label).sort();
    expect(labels).toEqual([SPEC.me.label, SPEC.sam.label, SPEC.srv.label].sort());
  });

  it('reaches the peer directly in both classes', () => {
    const s: PathSelection[] = directCallSelections();
    expect(s.map((x: PathSelection): string => x.traffic_class).sort()).toEqual(['reliable', 'unreliable']);
    expect(s.every((x: PathSelection): boolean => x.category === 'direct')).toBe(true);
    expect(s.every((x: PathSelection): boolean => x.hops.length === 2)).toBe(true);
  });
});
