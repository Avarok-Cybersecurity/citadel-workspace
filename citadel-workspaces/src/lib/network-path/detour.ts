/**
 * A link that did not open while its traffic has another way. Behind a carrier's shared address no
 * direct path opens and relays carry everything, and some networks block WebTransport: that is how
 * such a network is, not an error. Pure.
 */
import type { GraphEdge, TopologyGraph } from './model';
import { routesTo, statusOf, type PathOption } from './paths';

const carries = (e: GraphEdge): boolean => e.state === 'active' || e.state === 'degraded';

/** Whether `edge` failed and nothing waits on it: a direct link to a peer another path reaches, or a spare link to the workspace while one is up. */
export function carriedAnotherWay(graph: TopologyGraph, edge: GraphEdge): boolean {
  if (edge.state !== 'failed' || edge.inUseBy.length > 0) return false;
  if (edge.pathKind === 'c2s') return [...graph.edges.values()].some((e: GraphEdge): boolean => e.pathKind === 'c2s' && e.source === graph.meId && carries(e));
  if (edge.pathKind !== 'direct') return false;
  const cid: bigint | null | undefined = graph.nodes.get(edge.source === graph.meId ? edge.target : edge.source)?.cid;
  return typeof cid === 'bigint' && routesTo(graph, cid).some((p: PathOption): boolean => statusOf(p) === 'ok');
}
