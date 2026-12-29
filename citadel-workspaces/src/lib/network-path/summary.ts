/**
 * The sentence that says how one class of traffic reaches a peer now, and the in-canvas notice a
 * change of path gets.
 */
import { CATEGORY_COPY, CLASS_COPY, transportLine } from './copy';
import type { GraphNode, PathCategory, TrafficClass } from './model';
import type { PathOption } from './paths';

/** A hop's name, with the region the agent reported for it (whatever its kind) and none it did not. */
function viaName(n: GraphNode): string {
  const facts: string[] = [n.kind === 'transformer' ? 'Transformer' : null, n.region].filter((f: string | null): f is string => f !== null);
  return facts.length === 0 ? n.label : `${n.label} (${facts.join(', ')})`;
}

/** "Video/Audio media · You → Sam: via Relay 1 (Transformer, eu-west) · TURN-UDP · 84 ms · encrypted end to end · relay sees only ciphertext". */
export function summaryLine(cls: TrafficClass, peerLabel: string, path: PathOption): string {
  const via: string = path.via.length === 0 ? 'direct' : `via ${path.via.map(viaName).join(' + ')}`;
  // This device's own leg, which is the one it knows; the workspace's relaying is named as such.
  const leg: string = transportLine([path.edges[path.category === 'server_relay' ? path.edges.length - 1 : 0]]);
  const sees: string = path.via.length === 0 ? 'no relay in the path' : `${path.via.some((n) => n.kind === 'workspace_server') ? 'server' : 'relay'} sees only ciphertext`;
  const down: boolean = path.edges.some((e): boolean => e.state === 'failed');
  const rtt: string = down ? 'no connection' : path.metrics.rttMs === null ? 'not measured yet' : `${Math.round(path.metrics.rttMs)} ms`;
  const sealed: string = path.edges.every((e): boolean => e.encrypted) ? 'encrypted end to end' : 'not sealed end to end on every hop';
  return `${CLASS_COPY[cls].label} · You → ${peerLabel}: ${via} · ${leg} · ${rtt} · ${sealed} · ${sees}`;
}

/** "Messaging: Direct → Volunteer", or null when the kind of path did not change. */
export function changeNotice(cls: TrafficClass, before: PathCategory | null, after: PathCategory | null): string | null {
  if (before === after) return null;
  const label = (c: PathCategory | null): string => (c === null ? 'none' : CATEGORY_COPY[c]);
  return `${CLASS_COPY[cls].label}: ${label(before)} → ${label(after)}`;
}
