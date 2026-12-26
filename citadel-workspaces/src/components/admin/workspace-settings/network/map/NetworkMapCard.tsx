/**
 * Settings → Network's first card: this device's own connections, live. The same graph the network
 * path dialog draws (TopologyCanvas, fetched with React Flow only once there is a map), the
 * session's rates and load over it, and the far ends as a list under it. A card or a row opens that
 * node's details and settings. Everything here is this account's session on this device, never
 * another member's or another account's.
 */
import { lazy, Suspense, useMemo, type LazyExoticComponent, type ReactNode } from 'react';
import { Route } from 'lucide-react';
import type { NodeAct, NodeActs } from '@/components/network-path/graph/node-acts';
import type { TopologyCanvas as TopologyCanvasType } from '@/components/network-path/graph/TopologyCanvas';
import { UpdatedAgo } from '@/components/network-path/UpdatedAgo';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMotionTier } from '@/hooks/use-motion-tier';
import { cn } from '@/lib/utils';
import type { NetworkPathAgent } from '@/lib/network-path/commands';
import { connections, type ConnectionView } from '@/lib/network-path/connections';
import { captionOf, MAP_COPY } from '@/lib/network-path/map-copy';
import type { GraphNode, TopologyGraph } from '@/lib/network-path/model';
import { edgeTraffic, nodeTraffic, sessionTraffic, type Traffic, type TrafficSamples } from '@/lib/network-path/traffic';
import { CARD, CARD_HEAD, ICON_TILE, MUTED } from '../network-styles';
import type { TurnRows } from '../use-turn-rows';
import { ConnectionList } from './ConnectionList';
import { LiveFigures } from './LiveFigures';
import { NodeDialog, type OpenChat } from './NodeDialog';
import { useLiveNetwork, type LiveNetwork } from './use-live-network';

export interface NetworkMapSource {
  /** This tab's session: whose connections these are, and who the settings act as. */
  cid: bigint;
  agent: NetworkPathAgent;
  openChat: OpenChat;
}

interface Opened {
  turn: TurnRows | null;
  /** The node whose details are open. */
  openId: string | null;
  onOpen: (id: string | null) => void;
}

const TopologyCanvas: LazyExoticComponent<typeof TopologyCanvasType> =
  lazy(() => import('@/components/network-path/graph/TopologyCanvas').then((m) => ({ default: m.TopologyCanvas })));

function captionsOf(graph: TopologyGraph, samples: TrafficSamples): ReadonlyMap<string, string> {
  const said: Map<string, string> = new Map();
  for (const e of graph.edges.values()) {
    const far: GraphNode | undefined = graph.nodes.get(e.target === graph.meId ? e.source : e.target);
    const caption: string | null = far === undefined ? null : captionOf(far, edgeTraffic(graph, samples, e));
    if (caption !== null) said.set(e.id, caption);
  }
  return said;
}

const opensDetails = (open: (id: string) => void): NodeActs => ({
  enterTo: 'open one',
  of: (n: GraphNode): NodeAct => ({ hint: 'open its details and settings', run: (): void => open(n.id) }),
});

function Head({ children }: { children?: ReactNode }): JSX.Element {
  return (
    <div className={CARD_HEAD}>
      <div className="min-w-0">
        <h3 id="network-map" className="text-[14px] font-semibold text-foreground">{MAP_COPY.title}</h3>
        <p className={`m-0 ${MUTED}`}>{MAP_COPY.what}</p>
      </div>
      {children}
    </div>
  );
}

function Waiting(): JSX.Element {
  return (
    <div role="status" className="grid justify-items-center gap-[6px] px-[16px] py-[28px] text-center" data-testid="map-waiting">
      <span className={`${ICON_TILE} h-[44px] w-[44px] rounded-[12px]`} aria-hidden="true"><Route className="h-[18px] w-[18px]" /></span>
      <b className="text-[14px] text-foreground">{MAP_COPY.waitingTitle}</b>
      <p className="m-0 max-w-[420px] text-[13px] text-muted-foreground">{MAP_COPY.waiting}</p>
    </div>
  );
}

function Drawn({ graph, live, source, turn, openId, onOpen }: { graph: TopologyGraph; live: LiveNetwork; source: NetworkMapSource } & Opened): JSX.Element {
  const phone: boolean = useIsMobile();
  const moving: boolean = useMotionTier() === 'full' && !live.stale;
  const acts: NodeActs = useMemo((): NodeActs => opensDetails(onOpen), [onOpen]);
  const captions: ReadonlyMap<string, string> = useMemo(() => captionsOf(graph, live.samples), [graph, live.samples]);
  const list: ConnectionView[] = useMemo(() => connections(graph, live.choices), [graph, live.choices]);
  return (
    <>
      <LiveFigures graph={graph} traffic={sessionTraffic(graph, live.samples)} history={live.history} server={list.find((c: ConnectionView): boolean => c.node.kind === 'workspace_server') ?? null} />
      {live.stale && <p role="status" className="m-0 mx-[16px] mb-[12px] rounded-[8px] bg-warning/10 px-[10px] py-[8px] text-[13px] text-foreground" data-testid="map-stale">{MAP_COPY.stale}</p>}
      <div className={cn('border-t border-border', phone ? 'h-[400px]' : 'h-[500px]')} data-testid="map-canvas">
        <Suspense fallback={<p role="status" className={`m-0 grid h-full place-items-center ${MUTED}`}>Drawing the map…</p>}>
          <TopologyCanvas graph={graph} cls="messaging" chosenId={null} path={null} phone={phone} moving={moving} acts={acts} captions={captions} scrolls="page" />
        </Suspense>
      </div>
      {graph.omittedPeers > 0 && <p className={`m-0 border-t border-border px-[16px] py-[8px] ${MUTED}`} data-testid="map-omitted">{MAP_COPY.omitted(graph.omittedPeers)}</p>}
      <ConnectionList list={list} trafficOf={(n: GraphNode): Traffic => nodeTraffic(graph, live.samples, n)} onOpen={onOpen} />
      {openId !== null && <NodeDialog nodeId={openId} live={live} graph={graph} cid={source.cid} agent={source.agent} turn={turn} openChat={source.openChat} onClose={(): void => onOpen(null)} />}
    </>
  );
}

function LiveMap({ source, ...opened }: { source: NetworkMapSource } & Opened): JSX.Element {
  const live: LiveNetwork = useLiveNetwork(source.agent, source.cid);
  const { graph } = live;
  return (
    <section className={CARD} aria-labelledby="network-map" data-testid="network-map">
      <Head>
        {graph !== null && <span className={`inline-flex items-center gap-[6px] ${MUTED}`} data-testid="map-updated">{live.stale ? <UpdatedAgo timestamp={graph.timestamp} seq={graph.seq} live={false} moving={false} /> : <><span className="h-[8px] w-[8px] rounded-full bg-success-emphasis" aria-hidden="true" />Live</>}</span>}
      </Head>
      {graph === null ? <Waiting /> : <Drawn graph={graph} live={live} source={source} {...opened} />}
    </section>
  );
}

/** `source` is null until this tab's session is known. */
export function NetworkMapCard({ source, ...opened }: { source: NetworkMapSource | null } & Opened): JSX.Element {
  if (source === null) return <section className={CARD} aria-labelledby="network-map" data-testid="network-map"><Head /><Waiting /></section>;
  // Keyed: the samples a rate is worked out from are one session's.
  return <LiveMap key={source.cid.toString()} source={source} {...opened} />;
}
