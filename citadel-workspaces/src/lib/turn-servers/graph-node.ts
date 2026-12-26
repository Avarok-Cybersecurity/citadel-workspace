/**
 * Which of the workspace's own TURN servers a relay on the network map is, if any.
 *
 * The agent names a relay by the entry that listed it, and says the workspace runs it. A relay is
 * one of these servers only when exactly one has its name, and its address where the agent gives
 * one: two servers may share a name, and a control must never act on the wrong one. Pure.
 */
import type { WorkspaceTurnServer } from 'citadel-workspace-client-ts';
import type { GraphNode, TopologyGraph } from '@/lib/network-path/model';
import { turnHost } from './turn-url';

export function workspaceTurnServerOf(node: GraphNode, servers: readonly WorkspaceTurnServer[]): WorkspaceTurnServer | null {
  if (node.kind !== 'turn_relay' || node.operator !== 'workspace_host') return null;
  const address: string | null = node.address?.replace(/^\[|\]$/g, '').toLowerCase() ?? null;
  const same: WorkspaceTurnServer[] = servers.filter((s: WorkspaceTurnServer): boolean =>
    s.label === node.label && (address === null || s.urls.some((url: string): boolean => turnHost(url)?.toLowerCase() === address)));
  return same.length === 1 ? same[0] : null;
}

/** The map's card for one of the workspace's own servers; null while no connection of this session names it. */
export function nodeOfTurnServer(graph: TopologyGraph, server: WorkspaceTurnServer, servers: readonly WorkspaceTurnServer[]): GraphNode | null {
  return [...graph.nodes.values()].find((n: GraphNode): boolean => workspaceTurnServerOf(n, servers)?.id === server.id) ?? null;
}

/** The map's card for a relay Citadel provides, by the name both have; null for none, or for more than one. */
export function nodeOfProvidedRelay(graph: TopologyGraph, label: string): GraphNode | null {
  const named: GraphNode[] = [...graph.nodes.values()].filter((n: GraphNode): boolean =>
    n.label === label && (n.kind === 'transformer' || (n.kind === 'turn_relay' && n.operator !== 'workspace_host')));
  return named.length === 1 ? named[0] : null;
}
