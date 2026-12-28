/**
 * The dialog's side panel: which peer, and the paths to them (PeerPaths); then this device's own
 * connection to the workspace (WebSocket or WebTransport) and its measured standbys.
 */
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { cn } from '@/lib/utils';
import type { GraphNode } from '@/lib/network-path/model';
import { selectablePeers } from '@/lib/network-path/selection';
import { PathLegend } from './PathLegend';
import { PeerPaths, type PeerPathsProps } from './PeerPaths';
import { ServerPathsSection } from './ServerPathsSection';
import { SECTION_HEADING } from './panel-styles';

interface PathPanelProps extends PeerPathsProps {
  onPeer: (id: string) => void;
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

export function PathPanel({ onPeer, ...paths }: PathPanelProps): JSX.Element {
  return (
    <aside aria-label="Paths to the selected peer" data-testid="np-panel"
      className="grid min-h-0 content-start gap-[12px] overflow-auto border-l border-border px-[16px] py-[14px] max-md:overflow-visible max-md:border-l-0 max-md:border-t">
      <PeerPicker peers={selectablePeers(paths.graph)} peerId={paths.peerId} onPeer={onPeer} />
      <PeerPaths {...paths} />
      <ServerPathsSection graph={paths.graph} />
      <PathLegend />
    </aside>
  );
}
