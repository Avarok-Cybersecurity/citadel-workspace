/**
 * The live path (10 §10.5): You, the contact (with its VOLUNTEER ribbon) or relay if there is one,
 * the server, the internet, left to right, each used link with its pill and coloured by quality;
 * under it since when, and the rates in tabular figures; and the text equivalent, always in the
 * page. Where the agent has reported no path there is no drawing, only the reason. Flowing dashes only
 * at the Full motion tier: Lite, Off and the OS's reduced motion draw the same card still, and
 * nothing is said by movement alone. On a phone three hops stay in a row and four stack two by
 * two; labels wrap, never clip.
 */
import { Fragment } from 'react';
import { HeartHandshake } from 'lucide-react';
import type { VpnServerChoice, VpnView } from 'citadel-internal-service-wasm-client';
import { cn } from '@/lib/utils';
import { useMotionTier } from '@/hooks/use-motion-tier';
import type { TopologyGraph } from '@/lib/network-path/model';
import { STATE_COPY } from '@/lib/vpn/copy';
import type { LivePath, ReportedPath } from '@/lib/vpn/live';
import { formatSince } from '@/lib/format-time';
import { carrierLabel, PATH_COPY, previewPath, reportedPath, type HopKind, type PathHop, type PathLink, type VpnPathView } from '@/lib/vpn/path';
import { SETTING_BLOCK } from '../setting-row';
import './vpn-path.css';

function pinned(choice: VpnServerChoice): bigint | null {
  if (choice === 'Automatic') return null;
  return 'WorkspaceServer' in choice ? choice.WorkspaceServer.cid : choice.Person.cid;
}

/** "You" and "Internet" are one word each: a narrow card takes its room from the names between them. */
const ENDS: ReadonlySet<HopKind> = new Set<HopKind>(['me', 'internet']);

function Hop({ hop }: { hop: PathHop }): JSX.Element {
  return (
    <div className={cn('relative rounded-[10px] border border-border bg-card px-[10px] py-[8px]', ENDS.has(hop.kind) ? 'shrink-0 whitespace-nowrap' : 'min-w-0')} data-testid="vpn-hop" data-kind={hop.kind}>
      {hop.volunteer && (
        <span className="mb-[4px] flex w-fit items-center gap-[3px] rounded-[4px] bg-success-emphasis px-[4px] text-xs font-semibold tracking-[0.02em] text-background" data-testid="vpn-volunteer-ribbon">
          <HeartHandshake className="h-[11px] w-[11px]" aria-hidden="true" />VOLUNTEER
        </span>
      )}
      <span className="block break-words text-[13px] font-semibold leading-tight text-foreground">{hop.label}</span>
    </div>
  );
}

function Link({ link, flowing }: { link: PathLink; flowing: boolean }): JSX.Element {
  return (
    <div className={cn('flex flex-1 flex-col items-center justify-center gap-[4px]', link.pill === null ? 'min-w-[16px]' : 'min-w-fit')} data-testid="vpn-link" data-quality={link.quality}>
      {link.pill !== null && <span className="whitespace-nowrap rounded-full bg-muted px-[6px] text-xs tabular-nums text-foreground">{link.pill}</span>}
      <div className={cn('vpn-link w-full', link.quality !== 'good' && link.quality, flowing && link.quality === 'good' && 'flowing')} />
    </div>
  );
}

function Since({ path, graph }: { path: ReportedPath; graph: TopologyGraph | null }): JSX.Element {
  const through: string | null = carrierLabel(graph, path.carrier);
  return (
    <p className="mt-[8px] break-words text-center text-xs text-muted-foreground" data-testid="vpn-path-since">
      {through === null ? PATH_COPY.directly : PATH_COPY.goesThrough(through)}
      {path.sinceMs !== null && <> since <time dateTime={new Date(path.sinceMs).toISOString()}>{formatSince(path.sinceMs)}</time></>}.
    </p>
  );
}

function Drawing({ drawn, flowing, children }: { drawn: VpnPathView; flowing: boolean; children: React.ReactNode }): JSX.Element {
  const four: boolean = drawn.hops.length === 4;
  return (
    <figure className="rounded-[12px] border border-border bg-surface p-[12px]" aria-describedby="vpn-path-spoken">
      <div aria-hidden="true" className={cn('flex items-center', four && 'max-md:grid max-md:grid-cols-2 max-md:gap-[8px]')}>
        {drawn.hops.map((hop: PathHop, i: number): JSX.Element => (
          <Fragment key={hop.kind}>
            <Hop hop={hop} />
            {i < drawn.links.length && (four ? <div className="contents max-md:hidden"><Link link={drawn.links[i]} flowing={flowing} /></div> : <Link link={drawn.links[i]} flowing={flowing} />)}
          </Fragment>
        ))}
      </div>
      {children}
      {drawn.rates !== null && <p aria-hidden="true" className="mt-[4px] text-center text-[13px] tabular-nums text-foreground" data-testid="vpn-rates">{drawn.rates}</p>}
      <figcaption id="vpn-path-spoken" className="sr-only" data-testid="vpn-path-spoken">{drawn.spoken}</figcaption>
    </figure>
  );
}

export function VpnPathCard({ view, graph, path }: { view: VpnView; graph: TopologyGraph | null; path: LivePath }): JSX.Element {
  const fullMotion: boolean = useMotionTier() === 'full';
  if (path.shown === 'path') {
    return (
      <div className={SETTING_BLOCK} data-testid="vpn-path-card" data-path={path.carrier.kind}>
        <Drawing drawn={reportedPath(graph, path, view.status.server, view.offered)} flowing={fullMotion}><Since path={path} graph={graph} /></Drawing>
      </div>
    );
  }
  return (
    <div className={SETTING_BLOCK} data-testid="vpn-path-card" data-path={path.shown}>
      {path.shown === 'preview'
        ? <Drawing drawn={previewPath(view.offered, pinned(view.settings.server))} flowing={false}>{null}</Drawing>
        : <p className="text-sm text-muted-foreground">{STATE_COPY.noPath[path.shown]}</p>}
    </div>
  );
}
