/**
 * The card a node or a link opens: on hover or focus, and pinned by a tap or click (a finger has
 * no hover, so nothing here is reachable only by hovering). A node says what it is, its NAT and
 * links (a relay also its country, and its address with the IPs it resolved to); a link its transport, state, figures, what it
 * carries and who can read it.
 */
import { Lock, ShieldCheck } from 'lucide-react';
import { CountryFlag } from '@/components/network-path/CountryFlag';
import { RelayAddress } from '@/components/network-path/RelayAddress';
import { countryName } from '@/lib/country/country-flag';
import { COST_COPY, KIND_COPY, ms, NAT_COPY, DETOUR_COPY, noConnectionLine, PLATFORM_COPY, reachCopy, throughput, TRANSPORT_COPY, USAGE_COPY, WT_NOT_IN_BROWSER_WHY, WT_STATE_COPY, type TagCopy } from '@/lib/network-path/copy';
import { shownWtState } from '@/lib/network-path/browser-webtransport';
import { useWebTransportRefusedHere } from '../use-webtransport-refused-here';
import type { GraphEdge, GraphNode, TopologyGraph } from '@/lib/network-path/model';

export type TipTarget = { kind: 'node'; id: string } | { kind: 'edge'; id: string };

export interface TipPlacement { target: TipTarget; x: number; y: number; pinned: boolean }

const KV: string = 'grid grid-cols-[auto_1fr] gap-x-[12px] gap-y-[2px] [&>span:nth-child(odd)]:text-muted-foreground [&>span:nth-child(even)]:text-right [&>span:nth-child(even)]:tabular-nums';
const PILL: string = 'inline-flex items-center rounded-full bg-surface px-[6px] text-[10.5px] leading-[17px] text-muted-foreground';
const canRelay = (n: GraphNode): boolean => n.kind !== 'peer' && n.kind !== 'me' && n.kind !== 'unknown';
const figure = (v: string | null): string => v ?? 'not measured';

function NodeTip({ graph, node }: { graph: TopologyGraph; node: GraphNode }): JSX.Element {
  const links: GraphEdge[] = [...graph.edges.values()].filter((e: GraphEdge): boolean => e.source === node.id || e.target === node.id);
  const nat: TagCopy = reachCopy(node);
  const refusedHere: boolean = useWebTransportRefusedHere();
  const wtNotHere: boolean = node.webTransport !== null && shownWtState(node.webTransport.state, refusedHere) === 'not_in_browser';
  return (
    <>
      <b className="mb-[4px] block text-[13px]">{node.label}</b>
      <div className={KV}>
        <span>Kind</span><span>{KIND_COPY[node.kind]}</span>
        <span>{node.reach.kind === 'public_endpoint' ? 'Reached' : 'NAT'}</span><span data-testid="np-tip-reach">{nat.label}</span>
        {node.platform !== null && <><span>Platform</span><span>{PLATFORM_COPY[node.platform]}</span></>}
        {node.region !== null && <><span>Region</span><span>{node.region}</span></>}
        {countryName(node.country) !== null && (
          <><span>Country</span><span className="inline-flex items-center justify-end gap-[4px]"><CountryFlag code={node.country} />{countryName(node.country)}</span></>
        )}
        {node.address !== null && <><span>Address</span><span className="pointer-events-auto min-w-0"><RelayAddress host={node.address} ips={node.ips} size="inline" /></span></>}
        {node.webTransport !== null && (
          <><span>WebTransport</span><span data-testid="np-tip-wt">{WT_STATE_COPY[shownWtState(node.webTransport.state, refusedHere)]}</span></>
        )}
        <span>Links</span><span>{links.filter((e: GraphEdge): boolean => e.state === 'active').length} active · {links.length} total</span>
      </div>
      <p className="mt-[6px] text-muted-foreground">{nat.detail}</p>
      {wtNotHere && <p className="mt-[4px] text-muted-foreground" data-testid="np-tip-wt-why">{WT_NOT_IN_BROWSER_WHY}</p>}
      {canRelay(node) && (
        <div className="mt-[6px] flex items-center gap-[5px] text-success-emphasis">
          <ShieldCheck className="h-[14px] w-[14px]" aria-hidden="true" />{node.kind === 'volunteer' ? 'Volunteers relaying for others · ' : ''}Forwards ciphertext only
        </div>
      )}
    </>
  );
}

function EdgeTip({ graph, edge, detoured }: { graph: TopologyGraph; edge: GraphEdge; detoured: boolean }): JSX.Element {
  const a: GraphNode | undefined = graph.nodes.get(edge.source);
  const b: GraphNode | undefined = graph.nodes.get(edge.target);
  if (a === undefined || b === undefined) return <b>Link</b>;
  const m: GraphEdge['metrics'] = edge.metrics;
  const hard: boolean = b.nat_behaviour === 'symmetric';
  return (
    <>
      <b className="mb-[4px] block text-[13px]">{a.kind === 'me' ? 'You' : a.label} → {b.label}</b>
      <div className="mb-[4px] flex gap-[4px]"><span className={PILL}>{TRANSPORT_COPY[edge.transport]}</span><span className={PILL}>{detoured ? 'not available here' : edge.state}</span></div>
      {detoured ? <p>{edge.pathKind === 'c2s' ? 'No connection' : noConnectionLine(edge.failure)}. {DETOUR_COPY}</p> : edge.state === 'failed' ? (
        <p>Attempt failed{edge.failure === null ? '' : ` (${edge.failure})`}{hard ? `; ${NAT_COPY[b.nat_behaviour].label} on the far side` : ''}.</p>
      ) : (
        <div className={KV}>
          <span>RTT</span><span>{figure(ms(m.rttMs))}</span>
          <span>Jitter</span><span>{figure(ms(m.jitterMs))}</span>
          <span>Loss</span><span>{figure(m.lossPct === null ? null : `${m.lossPct.toFixed(1)}%`)}</span>
          <span>Throughput</span><span>{figure(throughput(m.throughputKbps))}</span>
          <span>Cost</span><span>{COST_COPY[edge.cost]}</span>
          {m.source !== 'measured' && <><span>Figures</span><span>{m.source === 'predicted' ? 'predicted' : m.source === 'derived' ? 'derived' : 'reported by the peer'}</span></>}
        </div>
      )}
      {edge.inUseBy.length > 0 && <div className="my-[6px] flex flex-wrap gap-[4px]">{edge.inUseBy.map((c) => <span key={c} className={PILL}>{USAGE_COPY[c]}</span>)}</div>}
      {edge.encrypted && !detoured && (
        <div className="mt-[6px] flex items-center gap-[5px] text-success-emphasis">
          <Lock className="h-[12px] w-[12px]" aria-hidden="true" />Encrypted end to end{a.kind === 'me' && b.kind === 'peer' ? '' : ' · relay sees ciphertext'}
        </div>
      )}
    </>
  );
}

/** `detoured`: the link in `tip` did not open and its traffic goes another way. */
export function GraphTooltip({ graph, tip, detoured, width, height }: { graph: TopologyGraph; tip: TipPlacement; detoured: boolean; width: number; height: number }): JSX.Element | null {
  const node: GraphNode | undefined = tip.target.kind === 'node' ? graph.nodes.get(tip.target.id) : undefined;
  const edge: GraphEdge | undefined = tip.target.kind === 'edge' ? graph.edges.get(tip.target.id) : undefined;
  if (node === undefined && edge === undefined) return null;
  const w: number = 240;
  const left: number = Math.max(8, Math.min(width - w - 8, tip.x - w / 2));
  const above: boolean = tip.y > 190;
  return (
    <div role="tooltip" data-testid="np-tooltip" data-pinned={tip.pinned}
      className="pointer-events-none absolute z-[5] w-[240px] rounded-[10px] border border-border bg-card px-[12px] py-[10px] text-[12px] text-foreground shadow-lg"
      style={above ? { left, bottom: Math.max(8, height - tip.y + 12) } : { left, top: Math.min(height - 8, tip.y + 16) }}>
      {node !== undefined ? <NodeTip graph={graph} node={node} /> : edge !== undefined && <EdgeTip graph={graph} edge={edge} detoured={detoured} />}
    </div>
  );
}
