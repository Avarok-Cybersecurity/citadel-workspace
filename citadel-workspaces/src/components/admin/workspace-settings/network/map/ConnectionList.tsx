/**
 * The far ends of this session's connections as a list: the same details as the map's cards, for a
 * finger, a screen reader, and anyone who would rather read a list.
 */
import { ArrowDown, ArrowUp, ChevronRight, Server } from 'lucide-react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import type { ConnectionView } from '@/lib/network-path/connections';
import { ms } from '@/lib/network-path/copy';
import { connectionText, MAP_COPY, trafficText } from '@/lib/network-path/map-copy';
import type { GraphNode } from '@/lib/network-path/model';
import type { Traffic } from '@/lib/network-path/traffic';
import { ICON_TILE, MUTED } from '../network-styles';

interface ConnectionListProps {
  list: readonly ConnectionView[];
  trafficOf: (node: GraphNode) => Traffic;
  onOpen: (nodeId: string) => void;
}

function Row({ view, traffic, onOpen }: { view: ConnectionView; traffic: Traffic; onOpen: () => void }): JSX.Element {
  const { node } = view;
  return (
    <li className="[&+&]:border-t [&+&]:border-border">
      <button type="button" onClick={onOpen} data-testid="map-connection" data-kind={node.kind} aria-haspopup="dialog"
        className="flex min-h-[56px] w-full items-center gap-[12px] px-[16px] py-[8px] text-left hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        {node.kind === 'peer'
          ? <MemberAvatar username={node.label} name={node.label} className="h-[34px] w-[34px] shrink-0 text-xs" />
          : <span className={ICON_TILE} aria-hidden="true"><Server className="h-[18px] w-[18px]" /></span>}
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-[12px] gap-y-[2px]">
          <span className="min-w-[140px] flex-1">
            <b className="block truncate text-[13.5px] font-semibold text-foreground">{node.label}</b>
            <span className={`block ${MUTED}`}>{connectionText(view)}</span>
          </span>
          <span className="flex flex-wrap items-center gap-x-[12px] text-[12px] tabular-nums text-foreground">
            {view.rttMs !== null && <span>{ms(view.rttMs)}</span>}
            {traffic.kind !== 'unreported' && traffic.kind !== 'uncounted' && (
              <>
                <span className="inline-flex items-center gap-[2px]"><ArrowDown className="h-[12px] w-[12px]" aria-label="Down" />{trafficText(traffic, 'down')}</span>
                <span className="inline-flex items-center gap-[2px]"><ArrowUp className="h-[12px] w-[12px]" aria-label="Up" />{trafficText(traffic, 'up')}</span>
              </>
            )}
          </span>
        </span>
        <ChevronRight className="h-[16px] w-[16px] shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  );
}

export function ConnectionList({ list, trafficOf, onOpen }: ConnectionListProps): JSX.Element {
  return (
    <div className="border-t border-border">
      <ul className="m-0 list-none p-0" aria-label="Your connections">
        {list.map((view: ConnectionView): JSX.Element => <Row key={view.node.id} view={view} traffic={trafficOf(view.node)} onOpen={(): void => onOpen(view.node.id)} />)}
      </ul>
      {!list.some((v: ConnectionView): boolean => v.node.kind === 'peer') && <p className={`m-0 border-t border-border px-[16px] py-[12px] ${MUTED}`} data-testid="map-no-peers">{MAP_COPY.noPeers}</p>}
    </div>
  );
}
