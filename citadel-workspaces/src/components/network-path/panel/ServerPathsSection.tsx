/**
 * This device's connection to the workspace server: which transport it is on now (WebSocket or
 * WebTransport), and each WebTransport path the agent measured through one of our relays, with its
 * round trip and loss. A relay is named with its address; nothing here names a peer.
 */
import { Fragment } from 'react';
import { Waypoints } from '@/components/network-path/network-path-icons';
import { CountryFlag } from '@/components/network-path/CountryFlag';
import { cn } from '@/lib/utils';
import { ms, SERVER_PATH_COPY, serverPathFailure, TRANSPORT_COPY, WT_NOT_IN_BROWSER_WHY, type ServerPathFailure } from '@/lib/network-path/copy';
import { useWebTransportRefusedHere } from '../use-webtransport-refused-here';
import type { GraphNode, TopologyGraph } from '@/lib/network-path/model';
import { serverConnection, type ServerConnectionView, type ServerPathStatus, type ServerPathView } from '@/lib/network-path/server-paths';
import { SECTION_HEADING } from './panel-styles';

const TONE: Readonly<Record<ServerPathStatus, string>> = {
  use: 'bg-success/10 text-success-emphasis',
  standby: 'bg-surface text-muted-foreground',
  probing: 'bg-surface text-muted-foreground',
  failed: 'bg-destructive/12 text-destructive-emphasis',
  not_in_browser: 'bg-muted text-muted-foreground',
};
/** A path the network blocks while the workspace is connected over another is how that network is, not an error. */
const toneOf = (status: ServerPathStatus, connected: boolean): string => TONE[status === 'failed' && connected ? 'standby' : status];
const BADGE: string = 'whitespace-nowrap rounded-full px-[6px] text-xs font-semibold leading-[17px]';

function Relay({ node }: { node: GraphNode }): JSX.Element {
  return (
    <span className="contents">
      {node.kind === 'transformer' && <Waypoints className="h-[12px] w-[12px]" aria-label="Transformer" />}
      <CountryFlag code={node.country} />
      {node.label}{node.region !== null && ` (${node.region})`}
      {node.address !== null && <span className="break-all font-mono" title="Relay address" data-testid="np-relay-address">{node.address}</span>}
    </span>
  );
}

function Failed({ failure }: { failure: ServerPathFailure }): JSX.Element {
  return (
    <span className="grid gap-[2px]">
      <span data-testid="np-server-figures">{failure.line}</span>
      {failure.details !== null && (
        <details data-testid="np-server-failure-details">
          <summary className="flex min-h-[28px] cursor-pointer items-center rounded-sm max-md:min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Details</summary>
          <span className="block break-words font-mono">{failure.details}</span>
        </details>
      )}
    </span>
  );
}

function Figures({ path }: { path: ServerPathView }): JSX.Element {
  if (path.status === 'not_in_browser') return <span data-testid="np-server-not-in-browser">{WT_NOT_IN_BROWSER_WHY}</span>;
  if (path.status === 'failed') return <Failed failure={serverPathFailure(path.failure)} />;
  const rtt: string | null = ms(path.metrics.rttMs);
  const figures: string[] = [rtt, path.metrics.lossPct === null ? null : `${path.metrics.lossPct.toFixed(1)}% loss`].filter((f): f is string => f !== null);
  if (figures.length === 0) return <span data-testid="np-server-figures">{path.status === 'probing' ? 'Measuring…' : 'Not measured yet'}</span>;
  return <span data-testid="np-server-figures">{figures.join(' · ')}</span>;
}

function Row({ path, connected }: { path: ServerPathView; connected: boolean }): JSX.Element {
  return (
    <li data-testid="np-server-path" data-status={path.status} data-transport={path.transport}
      className={cn('grid gap-[3px] rounded-[10px] border px-[10px] py-[8px] text-[12px]', path.status === 'use' ? 'border-primary-accent bg-primary/5' : 'border-border')}>
      <div className="flex flex-wrap items-center gap-[6px]">
        <b className="mr-auto text-[13px] font-semibold text-foreground">{TRANSPORT_COPY[path.transport]}</b>
        <span className={cn(BADGE, toneOf(path.status, connected))}>{SERVER_PATH_COPY[path.status]}</span>
      </div>
      <div className="flex flex-wrap items-center gap-[4px] text-muted-foreground">
        <span>You</span>
        {path.via.map((n: GraphNode) => <Fragment key={n.id}><span aria-hidden="true">→</span><Relay node={n} /></Fragment>)}
        <span aria-hidden="true">→</span><span>Workspace server</span>
      </div>
      <div className="tabular-nums text-muted-foreground"><Figures path={path} /></div>
    </li>
  );
}

export function ServerPathsSection({ graph }: { graph: TopologyGraph }): JSX.Element | null {
  const view: ServerConnectionView | null = serverConnection(graph, useWebTransportRefusedHere());
  if (view === null || view.paths.length === 0) return null;
  return (
    <section data-testid="np-server-paths" aria-labelledby="np-server-paths-heading">
      <h3 id="np-server-paths-heading" className={SECTION_HEADING}>Connection to the workspace</h3>
      <p className="m-0 mb-[6px] text-[12px] text-muted-foreground" data-testid="np-active-transport">
        {view.activeTransport === null ? 'Not connected right now.' : `Connected over ${TRANSPORT_COPY[view.activeTransport]}.`}
      </p>
      <ol className="m-0 grid list-none gap-[6px] p-0">
        {view.paths.map((p: ServerPathView) => <Row key={p.key} path={p} connected={view.activeTransport !== null} />)}
      </ol>
    </section>
  );
}
