/** The session as a whole, live: down and up now and over the last minute, the connection to the workspace, and the links in use. */
import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { linksInUse, type ConnectionView } from '@/lib/network-path/connections';
import { ms } from '@/lib/network-path/copy';
import { MAP_COPY, trafficText } from '@/lib/network-path/map-copy';
import type { TopologyGraph } from '@/lib/network-path/model';
import type { RateAt, Traffic } from '@/lib/network-path/traffic';
import { MUTED } from '../network-styles';
import { RateGraph } from './RateGraph';

function Tile({ label, value, note, id }: { label: ReactNode; value: string; note: string; id: string }): JSX.Element {
  return (
    <div className="grid min-w-0 content-start gap-[2px] rounded-[10px] bg-surface px-[12px] py-[10px]" data-testid={`map-figure-${id}`}>
      <dt className="flex items-center gap-[4px] text-[12px] text-muted-foreground">{label}</dt>
      <dd className="m-0 text-[17px] font-semibold tabular-nums leading-tight text-foreground">{value}</dd>
      <dd className={`m-0 ${MUTED}`}>{note}</dd>
    </div>
  );
}

/** "0.2% loss" beside the round trip; why there is none where the agent measures none. */
function serverNote(server: ConnectionView | null): string {
  if (server === null) return 'Not connected';
  if (server.rttMs === null) return 'Round trip not measured';
  return server.lossPct === null ? 'Round trip' : `Round trip · ${server.lossPct.toFixed(1)}% loss`;
}

export function LiveFigures({ graph, traffic, history, server }: { graph: TopologyGraph; traffic: Traffic; history: readonly RateAt[]; server: ConnectionView | null }): JSX.Element {
  const links: ReturnType<typeof linksInUse> = linksInUse(graph);
  return (
    <div className="grid gap-[8px] px-[16px] py-[12px]">
      <dl className="m-0 grid grid-cols-2 gap-[8px] lg:grid-cols-4" data-testid="map-figures">
        <Tile id="down" label={<><ArrowDown className="h-[12px] w-[12px]" aria-hidden="true" />Down</>} value={trafficText(traffic, 'down')} note="All your connections" />
        <Tile id="up" label={<><ArrowUp className="h-[12px] w-[12px]" aria-hidden="true" />Up</>} value={trafficText(traffic, 'up')} note="All your connections" />
        <Tile id="links" label="Links in use" value={`${links.inUse} of ${links.total}`} note="Lines on the map" />
        <Tile id="server" label="To the workspace" value={server === null ? 'Offline' : ms(server.rttMs) ?? 'Connected'} note={serverNote(server)} />
      </dl>
      {(traffic.kind === 'measuring' || traffic.kind === 'rate') && <RateGraph history={history} />}
      {traffic.kind === 'unreported' && <p className={`m-0 ${MUTED}`} data-testid="map-unreported">{MAP_COPY.unreported}</p>}
    </div>
  );
}
