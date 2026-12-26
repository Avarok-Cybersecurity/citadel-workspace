/**
 * One node of the map in full: its live figures, then the settings it has. Centred on a wide
 * screen, a bottom sheet on a phone; Escape closes it and focus returns to the card or row that
 * opened it (ui/dialog). Each kind offers only what is really its own to change.
 */
import { MessageSquare } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ServerPathsSection } from '@/components/network-path/panel/ServerPathsSection';
import type { NetworkPathAgent } from '@/lib/network-path/commands';
import { connections, linkTo, type ConnectionView } from '@/lib/network-path/connections';
import { MAP_COPY, nodeKindText } from '@/lib/network-path/map-copy';
import type { GraphEdge, GraphNode, TopologyGraph } from '@/lib/network-path/model';
import { nodeTraffic } from '@/lib/network-path/traffic';
import { BUTTON_PRIMARY } from '../network-styles';
import type { TurnRows } from '../use-turn-rows';
import { CarriedList } from './CarriedList';
import { NodeFacts, type NodeFigures } from './NodeFacts';
import { PeerDetails } from './PeerDetails';
import { RelayDetails } from './RelayDetails';
import type { LiveNetwork } from './use-live-network';
import { VolunteerSettings } from './VolunteerSettings';

export interface OpenChat { (peer: { cid: bigint; username: string }): void }

interface NodeDialogProps {
  nodeId: string;
  live: LiveNetwork;
  graph: TopologyGraph;
  cid: bigint;
  agent: NetworkPathAgent;
  /** Null until this tab's session can ask the workspace. */
  turn: TurnRows | null;
  openChat: OpenChat;
  onClose: () => void;
}

/** A sheet from the bottom edge on a phone; its height is what the keyboard leaves (`--app-*`, as ui/dialog's own). */
const SHEET: string = 'max-md:left-0 max-md:top-[calc(var(--app-top,0px)+var(--app-height,100dvh))] max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:-translate-y-full max-md:rounded-b-none max-md:rounded-t-[18px] max-md:border-x-0 max-md:border-b-0 max-md:px-[16px] max-md:pb-[calc(16px+env(safe-area-inset-bottom))] max-md:max-h-[calc(var(--app-height,100dvh)*0.92)] max-md:data-[state=open]:slide-in-from-left-0 max-md:data-[state=open]:slide-in-from-top-0 max-md:data-[state=closed]:slide-out-to-left-0 max-md:data-[state=closed]:slide-out-to-top-0';

/** The path in use to a far end; this device's own link to a hop; nothing for this device itself. */
function figuresOf(live: LiveNetwork, graph: TopologyGraph, node: GraphNode): NodeFigures | null {
  if (node.id === graph.meId) return null;
  const link: GraphEdge | null = linkTo(graph, node);
  const far: ConnectionView | undefined = connections(graph, live.choices).find((c: ConnectionView): boolean => c.node.id === node.id);
  if (far !== undefined) return { rttMs: far.rttMs, lossPct: far.lossPct, bestKbps: link?.metrics.throughputKbps ?? null };
  return { rttMs: link?.metrics.rttMs ?? null, lossPct: link?.metrics.lossPct ?? null, bestKbps: link?.metrics.throughputKbps ?? null };
}

function Settings({ node, live, graph, cid, agent, turn, openChat, onClose }: Omit<NodeDialogProps, 'nodeId'> & { node: GraphNode }): JSX.Element | null {
  switch (node.kind) {
    case 'me': return <VolunteerSettings cid={cid} show="all" />;
    case 'peer': {
      const peer: bigint | null = node.cid;
      return (
        <>
          {peer !== null && (
            <button type="button" className={`${BUTTON_PRIMARY} justify-self-start max-md:w-full`} data-testid="node-open-chat" onClick={(): void => { onClose(); openChat({ cid: peer, username: node.label }); }}>
              <MessageSquare className="h-[14px] w-[14px]" aria-hidden="true" />Open chat
            </button>
          )}
          <PeerDetails graph={graph} choices={live.choices} peer={node} cid={cid} agent={agent} />
        </>
      );
    }
    case 'workspace_server': return <ServerPathsSection graph={graph} />;
    case 'transformer':
    case 'turn_relay': return <RelayDetails graph={graph} relay={node} turn={turn} />;
    case 'volunteer': return <><CarriedList graph={graph} hop={node} /><VolunteerSettings cid={cid} show="consent" /></>;
    case 'unknown': return <CarriedList graph={graph} hop={node} />;
  }
}

export function NodeDialog({ nodeId, ...rest }: NodeDialogProps): JSX.Element {
  const { live, graph, onClose } = rest;
  const node: GraphNode | undefined = graph.nodes.get(nodeId);
  return (
    <Dialog open onOpenChange={(open: boolean): void => { if (!open) onClose(); }}>
      <DialogContent className={`content-start gap-[14px] p-[20px] outline-none md:max-w-[600px] ${SHEET}`} data-testid="node-dialog" data-kind={node?.kind}
        // The dialog itself, not its first control: that is a relay's address, whose focus opens its IPs, or a field that raises a phone's keyboard.
        onOpenAutoFocus={(event: Event): void => { event.preventDefault(); if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus(); }}>
        <div className="grid gap-[2px] pr-[36px]">
          <DialogTitle className="break-words text-[17px] leading-tight">{node?.label ?? 'Not connected'}</DialogTitle>
          <DialogDescription className="text-[13px]">{node === undefined ? MAP_COPY.gone : nodeKindText(node)}</DialogDescription>
        </div>
        {node !== undefined && (
          <>
            {live.stale && <p role="status" className="m-0 rounded-[8px] bg-warning/10 px-[10px] py-[8px] text-[13px] text-foreground">{MAP_COPY.stale}</p>}
            <NodeFacts node={node} traffic={nodeTraffic(graph, live.samples, node)} figures={figuresOf(live, graph, node)} />
            <Settings {...rest} node={node} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
