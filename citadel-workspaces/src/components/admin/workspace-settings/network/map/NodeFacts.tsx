/** A node's live figures and what is known of it, as a list of names and values; a value not known is left out or says so. */
import type { ReactNode } from 'react';
import { CountryFlag } from '@/components/network-path/CountryFlag';
import { RelayAddress } from '@/components/network-path/RelayAddress';
import { countryName } from '@/lib/country/country-flag';
import { ms, PLATFORM_COPY, reachCopy, throughput, WT_STATE_COPY } from '@/lib/network-path/copy';
import { MAP_COPY, trafficText } from '@/lib/network-path/map-copy';
import type { GraphNode } from '@/lib/network-path/model';
import type { Traffic } from '@/lib/network-path/traffic';
import { MUTED } from '../network-styles';

/** The figures of a node's connection, as the caller read them from the path or link it means. */
export interface NodeFigures {
  rttMs: number | null;
  lossPct: number | null;
  /** The best rate measured over the last ten seconds, both ways together; null where none is. */
  bestKbps: number | null;
}

function Fact({ name, children }: { name: string; children: ReactNode }): JSX.Element {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-[12px] py-[5px]">
      <dt className="shrink-0 text-[13px] text-muted-foreground">{name}</dt>
      <dd className="m-0 min-w-0 text-right text-[13px] tabular-nums text-foreground">{children}</dd>
    </div>
  );
}

export function NodeFacts({ node, traffic, figures }: { node: GraphNode; traffic: Traffic; figures: NodeFigures | null }): JSX.Element {
  const device: boolean = node.kind === 'me' || node.kind === 'peer' || node.kind === 'volunteer';
  const counted: boolean = traffic.kind !== 'unreported' && traffic.kind !== 'uncounted';
  const best: string | null = throughput(figures?.bestKbps ?? null);
  return (
    <section aria-label="Live figures" data-testid="node-facts">
      <dl className="m-0 grid gap-x-[28px] md:grid-cols-2">
        {counted && <Fact name="Down">{trafficText(traffic, 'down')}</Fact>}
        {counted && <Fact name="Up">{trafficText(traffic, 'up')}</Fact>}
        {figures !== null && <Fact name="Round trip">{ms(figures.rttMs) ?? 'Not measured'}</Fact>}
        {figures !== null && <Fact name="Loss">{figures.lossPct === null ? 'Not measured' : `${figures.lossPct.toFixed(1)}%`}</Fact>}
        {best !== null && <Fact name="Best in 10 s, both ways">{best}</Fact>}
        {device && <Fact name="NAT">{reachCopy(node).label}</Fact>}
        {device && node.platform !== null && <Fact name="Platform">{PLATFORM_COPY[node.platform]}</Fact>}
        {node.region !== null && node.region !== '' && <Fact name="Region">{node.region}</Fact>}
        {countryName(node.country) !== null && <Fact name="Country"><CountryFlag code={node.country} /> {countryName(node.country)}</Fact>}
        {node.address !== null && <Fact name="Address"><RelayAddress host={node.address} ips={node.ips} size="inline" /></Fact>}
        {node.webTransport !== null && <Fact name="WebTransport">{WT_STATE_COPY[node.webTransport.state]}</Fact>}
      </dl>
      {traffic.kind === 'unreported' && <p className={`m-0 mt-[4px] ${MUTED}`}>{MAP_COPY.unreported}</p>}
    </section>
  );
}
