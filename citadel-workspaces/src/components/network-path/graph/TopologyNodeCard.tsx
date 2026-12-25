/**
 * One card of the graph: what the node is (icon tile), its name and where it is (a relay's flag
 * when its operator declared a country, and on a desktop its address, whose IPs a popover gives), its NAT as a tag,
 * a ribbon for our relays ("Transformer") and for volunteers (a green heart), and a relay's
 * WebTransport edge with its state. The in-use path's
 * cards are outlined; with a peer chosen, the rest are dimmed.
 */
import { memo, type MemoExoticComponent } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { CircleHelp, Globe, Server, User, type LucideIcon } from 'lucide-react';
import { Cloud, HeartHandshake, Monitor, Waypoints } from '@/components/network-path/network-path-icons';
import { CountryFlag } from '@/components/network-path/CountryFlag';
import { RelayAddress } from '@/components/network-path/RelayAddress';
import { cn } from '@/lib/utils';
import { hopName, PLATFORM_COPY, reachCopy, WT_NOT_IN_BROWSER_WHY, WT_STATE_COPY, type TagCopy, type TagTone } from '@/lib/network-path/copy';
import { shownWtState, type WtShownState } from '@/lib/network-path/browser-webtransport';
import { useWebTransportRefusedHere } from '../use-webtransport-refused-here';
import type { GraphNode } from '@/lib/network-path/model';

export interface TopologyNodeData extends Record<string, unknown> {
  node: GraphNode;
  onPath: boolean;
  dimmed: boolean;
  chosen: boolean;
  phone: boolean;
}

export type TopologyFlowNode = Node<TopologyNodeData, 'topology'>;

const ICONS: Readonly<Record<GraphNode['kind'], LucideIcon>> = {
  me: Monitor, peer: User, volunteer: User, workspace_server: Server, turn_relay: Cloud, transformer: Waypoints, unknown: CircleHelp,
};

const iconOf = (n: GraphNode): LucideIcon => (n.kind === 'peer' && n.platform === 'browser' ? Globe : ICONS[n.kind]);

const TILE: Record<GraphNode['kind'], string> = {
  me: 'bg-primary text-primary-foreground',
  peer: 'bg-primary/15 text-primary-accent',
  volunteer: 'bg-primary/15 text-primary-accent',
  workspace_server: 'bg-surface text-foreground',
  turn_relay: 'bg-surface text-foreground',
  unknown: 'bg-surface text-muted-foreground',
  transformer: 'bg-gradient-to-br from-primary to-primary-accent text-primary-foreground',
};

const NAT_TONE: Record<TagTone, string> = {
  ok: 'text-success-emphasis border-success-emphasis/45',
  hard: 'text-warning-emphasis border-warning-emphasis/50',
  plain: 'text-muted-foreground border-border',
};

const TAG: string = 'absolute top-[-9px] whitespace-nowrap rounded-full border px-[6px] text-xs leading-[16px]';

/** The relay's WebTransport edge by its state: ready is green, being measured plain, unreachable red. */
const WT_TONE: Readonly<Record<WtShownState, string>> = {
  active: 'border-transparent bg-success-emphasis text-background',
  standby: 'text-success-emphasis border-success-emphasis/45 bg-card',
  probing: 'text-muted-foreground border-border bg-card',
  unreachable: 'text-destructive-emphasis border-destructive/50 bg-card',
  not_in_browser: 'text-muted-foreground border-border bg-card',
};

/** "WT · Standby" on the card's lower edge, named in full for a screen reader. */
function WebTransportBadge({ wt }: { wt: NonNullable<GraphNode['webTransport']> }): JSX.Element {
  const state: WtShownState = shownWtState(wt.state, useWebTransportRefusedHere());
  const words: string = WT_STATE_COPY[state];
  const why: string = state === 'not_in_browser' ? `. ${WT_NOT_IN_BROWSER_WHY}` : '';
  return (
    <span role="img" aria-label={`WebTransport: ${words}${why}`} title={`WebTransport edge: ${words}${why}`} data-testid="np-wt-badge" data-state={state}
      className={cn(TAG, 'bottom-[-9px] right-[8px] top-auto font-semibold', WT_TONE[state])}>
      WT · {words}
    </span>
  );
}

function TopologyNodeCardInner({ data }: NodeProps<TopologyFlowNode>): JSX.Element {
  const { node: n, onPath, dimmed, chosen, phone } = data;
  const Icon: LucideIcon = iconOf(n);
  const nat: TagCopy = reachCopy(n);
  const relayRibbon: boolean = n.kind === 'transformer' || n.kind === 'volunteer';
  const title: string = n.kind === 'me' ? `You · ${n.label}` : phone ? hopName(n.kind, n.label) : n.label;
  // A relay's or the server's platform says what its kind already does; a device's says which device.
  const device: boolean = n.kind === 'me' || n.kind === 'peer' || n.kind === 'volunteer';
  const meta: string = [n.platform === null || !device ? null : PLATFORM_COPY[n.platform], n.region, n.presence === 'online' ? null : n.presence === 'stale' ? 'Not heard from lately' : 'Offline']
    .filter((s: string | null): s is string => s !== null && s !== '').join(' · ');
  return (
    <div
      data-testid={`np-node-${n.kind}`}
      data-on-path={onPath}
      className={cn(
        'relative flex h-[60px] items-center gap-[10px] rounded-[12px] border bg-card px-[12px] text-left shadow-sm transition-[box-shadow,border-color] duration-300',
        phone ? 'w-[150px] gap-[7px] px-[8px]' : 'w-[192px]',
        n.kind === 'transformer' ? 'border-primary-accent/55' : 'border-border',
        onPath && 'border-primary-accent shadow-[0_0_0_3px_hsl(var(--primary-accent)/0.18)]',
        chosen && 'shadow-[0_0_0_3px_hsl(var(--primary-accent)/0.4)]',
        // Dimmed by what is drawn, not by opacity: text faded with its card fell below 4.5:1 (axe, both themes).
        dimmed && 'shadow-none',
      )}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
      {n.kind === 'transformer' && (
        <span className={cn(TAG, 'left-[8px] border-transparent bg-primary-accent font-semibold tracking-[0.02em] text-background')}>TRANSFORMER</span>
      )}
      {n.kind === 'volunteer' && (
        <span className={cn(TAG, 'left-[8px] flex items-center gap-[3px] border-transparent bg-success-emphasis font-semibold tracking-[0.02em] text-background')} data-testid="np-volunteer-ribbon">
          <HeartHandshake className="h-[11px] w-[11px]" aria-hidden="true" />VOLUNTEER
        </span>
      )}
      {!(phone && relayRibbon) && <span data-testid="np-node-reach" title={nat.detail} className={cn(TAG, 'right-[8px] bg-card', NAT_TONE[nat.tone])}>{nat.label}</span>}
      {n.webTransport !== null && <WebTransportBadge wt={n.webTransport} />}
      <span className={cn('grid shrink-0 place-items-center rounded-[9px] transition-opacity duration-300', dimmed && 'opacity-[0.45]', phone ? 'h-[28px] w-[28px]' : 'h-[34px] w-[34px]', TILE[n.kind])}>
        <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className={cn('block truncate font-semibold leading-tight', dimmed ? 'text-muted-foreground' : 'text-foreground', phone ? 'text-[12px]' : 'text-[13px]')}>{title}</span>
        {(meta !== '' || n.country !== null) && (
          <span className="flex min-w-0 items-center gap-[4px] text-[11.5px] text-muted-foreground">
            <CountryFlag code={n.country} /><span className="truncate">{meta}</span>
          </span>
        )}
        {/* A phone's card has no room for a touch-sized target: its tap opens the tooltip, which has one. */}
        {!phone && n.address !== null && <RelayAddress host={n.address} ips={n.ips} size="card" />}
      </span>
    </div>
  );
}

export const TopologyNodeCard: MemoExoticComponent<typeof TopologyNodeCardInner> = memo(TopologyNodeCardInner);
