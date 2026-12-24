/**
 * The live path (10 §10.5): You, the relay if there is one (with its VOLUNTEER ribbon), the server,
 * the internet, left to right, each used link with its pill and coloured by quality; the rates
 * under it in tabular figures; and the text equivalent, always in the page. Flowing dashes only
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
import { vpnPath, type PathHop, type PathLink, type VpnPathView } from '@/lib/vpn/path';
import { SETTING_BLOCK } from '../setting-row';
import './vpn-path.css';

function pinned(choice: VpnServerChoice): bigint | null {
  if (choice === 'Automatic') return null;
  return 'WorkspaceServer' in choice ? choice.WorkspaceServer.cid : choice.Person.cid;
}

function Hop({ hop }: { hop: PathHop }): JSX.Element {
  return (
    <div className="relative min-w-0 rounded-[10px] border border-border bg-card px-[10px] py-[8px]" data-testid="vpn-hop" data-kind={hop.kind}>
      {hop.volunteer && (
        <span className="mb-[4px] flex w-fit items-center gap-[3px] rounded-[4px] bg-success-emphasis px-[4px] text-[10px] font-semibold tracking-[0.02em] text-background" data-testid="vpn-volunteer-ribbon">
          <HeartHandshake className="h-[11px] w-[11px]" aria-hidden="true" />VOLUNTEER
        </span>
      )}
      <span className="block break-words text-[13px] font-semibold leading-tight text-foreground">{hop.label}</span>
    </div>
  );
}

function Link({ link, flowing }: { link: PathLink; flowing: boolean }): JSX.Element {
  return (
    <div className="flex min-w-[48px] flex-1 flex-col items-center justify-center gap-[4px]" data-testid="vpn-link" data-quality={link.quality}>
      {link.pill !== null && <span className="rounded-full bg-muted px-[6px] text-[11px] tabular-nums text-foreground">{link.pill}</span>}
      <div className={cn('vpn-link w-full', link.quality !== 'good' && link.quality, flowing && link.quality === 'good' && 'flowing')} />
    </div>
  );
}

export function VpnPathCard({ view, graph }: { view: VpnView; graph: TopologyGraph | null }): JSX.Element {
  const path: VpnPathView = vpnPath(graph, view.status, view.offered, pinned(view.settings.server));
  const flowing: boolean = useMotionTier() === 'full' && path.rates !== null;
  const four: boolean = path.hops.length === 4;
  return (
    <div className={SETTING_BLOCK} data-testid="vpn-path-card">
      <figure className="rounded-[12px] border border-border bg-surface p-[12px]" aria-describedby="vpn-path-spoken">
        <div aria-hidden="true" className={cn('flex items-center', four && 'max-md:grid max-md:grid-cols-2 max-md:gap-[8px]')}>
          {path.hops.map((hop: PathHop, i: number): JSX.Element => (
            <Fragment key={hop.kind}>
              <Hop hop={hop} />
              {i < path.links.length && (four ? <div className="contents max-md:hidden"><Link link={path.links[i]} flowing={flowing} /></div> : <Link link={path.links[i]} flowing={flowing} />)}
            </Fragment>
          ))}
        </div>
        {path.rates !== null && <p aria-hidden="true" className="mt-[8px] text-center text-[13px] tabular-nums text-foreground" data-testid="vpn-rates">{path.rates}</p>}
        <figcaption id="vpn-path-spoken" className="sr-only" data-testid="vpn-path-spoken">{path.spoken}</figcaption>
      </figure>
    </div>
  );
}
