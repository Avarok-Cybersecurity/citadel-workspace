/**
 * The dialog's side panel: which peer, which class (the two tabs), Auto or Manual, how the class
 * travels now, and every path the agent reports, in its order, with what each offers; then this
 * device's own connection to the workspace (WebSocket or WebTransport) and its measured standbys.
 */
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { cn } from '@/lib/utils';
import { orderLine } from '@/lib/network-path/copy';
import type { RelayAvailability } from '@/lib/network-path/relay-availability';
import type { GraphNode, PathChoices, TopologyGraph, TrafficClass } from '@/lib/network-path/model';
import { commandFor, panelView, selectablePeers, type PanelView, type PathCommand, type PathRowView } from '@/lib/network-path/selection';
import { ClassTabs, PANEL_ID, tabId } from './ClassTabs';
import { ModeControls } from './ModeControls';
import { PathLegend } from './PathLegend';
import { PathRowItem } from './PathRowItem';
import { PathSummaryCard } from './PathSummaryCard';
import { ServerPathsSection } from './ServerPathsSection';
import type { PathRefusal } from '../use-path-commands';
import { SECTION_HEADING } from './panel-styles';

interface PathPanelProps {
  graph: TopologyGraph;
  choices: PathChoices;
  peerId: string;
  cls: TrafficClass;
  onPeer: (id: string) => void;
  onClass: (cls: TrafficClass) => void;
  /** Null while nothing can be asked. */
  send: ((command: PathCommand) => void) | null;
  /** The agent's last refused pin, shown on the first row of the kind it named. */
  refusal: PathRefusal | null;
  onDismissRefusal: () => void;
  /** Why this session has no relays, or why its last relay lookup failed; null when there is nothing to say. */
  relays: RelayAvailability | null;
}

function PeerPicker({ peers, peerId, onPeer }: { peers: readonly GraphNode[]; peerId: string; onPeer: (id: string) => void }): JSX.Element {
  return (
    <section>
      <h3 className={SECTION_HEADING}>Peer</h3>
      <div className="flex flex-wrap gap-[6px]">
        {peers.map((p: GraphNode) => (
          <button key={p.id} type="button" aria-pressed={p.id === peerId} onClick={(): void => onPeer(p.id)} data-testid="np-peer"
            className={cn('flex min-h-[32px] items-center gap-[6px] rounded-full border py-0 pl-[4px] pr-[10px] text-[13px] text-foreground max-md:min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              p.id === peerId ? 'border-primary-accent bg-primary/10' : 'border-border hover:bg-accent')}>
            <MemberAvatar username={p.label} name={p.label} className="h-[24px] w-[24px] text-xs" />{p.label}
          </button>
        ))}
      </div>
    </section>
  );
}

export function PathPanel({ graph, choices, peerId, cls, onPeer, onClass, send, refusal, onDismissRefusal, relays }: PathPanelProps): JSX.Element {
  const peer: GraphNode | undefined = graph.nodes.get(peerId);
  const view: PanelView = panelView(graph, choices, peerId, cls);
  const ask = (a: { row: PathRowView } | { mode: 'auto' | 'manual' }): void => {
    const command: PathCommand | null = peer?.cid == null ? null : commandFor(view, peer.cid, cls, a);
    if (command !== null) send?.(command);
  };
  const label: string = peer?.label ?? 'this peer';
  const order: string | null = orderLine(cls, graph.policy?.get(cls) ?? null);
  const refused: PathRefusal | null = refusal !== null && peer?.cid === refusal.peerCid && refusal.cls === cls ? refusal : null;
  const refusedKey: string | null = refused === null ? null : view.rows.find((r: PathRowView): boolean => r.category === refused.category)?.key ?? null;
  return (
    <aside aria-label="Paths to the selected peer" data-testid="np-panel"
      className="grid min-h-0 content-start gap-[12px] overflow-auto border-l border-border px-[16px] py-[14px] max-md:overflow-visible max-md:border-l-0 max-md:border-t">
      <PeerPicker peers={selectablePeers(graph)} peerId={peerId} onPeer={onPeer} />
      <ClassTabs cls={cls} onChange={onClass} />
      <section role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(cls)} className="grid gap-[10px]" data-testid="np-tabpanel" data-class={cls}>
        <ModeControls view={view} cls={cls} peerLabel={label} onMode={send === null ? null : (mode): void => ask({ mode })} />
        <PathSummaryCard cls={cls} peerLabel={label} path={view.inUse} status={view.inUseStatus} />
        <h3 className={cn(SECTION_HEADING, 'mt-[4px]')}>{view.ranked ? 'Paths, best first' : 'Paths the agent reports'}</h3>
        {order !== null && <p className="m-0 text-[12px] text-muted-foreground" data-testid="np-order">{order}</p>}
        {relays !== null && (
          <p role="status" data-testid="np-relays" data-tone={relays.tone}
            className={cn('m-0 rounded-[6px] px-[8px] py-[6px] text-[12px]', relays.tone === 'missing' ? 'bg-warning/10 text-warning-emphasis' : 'bg-muted text-muted-foreground')}>
            {relays.text}
          </p>
        )}
        <ol className="m-0 grid list-none gap-[6px] p-0">
          {view.rows.map((row: PathRowView) => <PathRowItem key={row.key} row={row} refusal={row.key === refusedKey && refused !== null ? { reason: refused.reason, dismiss: onDismissRefusal } : null} onAct={send === null ? null : (r): void => ask({ row: r })} />)}
        </ol>
      </section>
      <ServerPathsSection graph={graph} />
      <PathLegend />
    </aside>
  );
}
