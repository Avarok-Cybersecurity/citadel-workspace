/**
 * The bar at the top of the pages outside the workspace shell: the logo where the first screen has
 * it, and, on every page but that one, the way back. Without an `aside` the logo is centred on a phone.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { BRAND_NAME } from '@/components/brand/artwork/brand-rules.generated';
import ROUTE_PATHS from '@/app-route-paths.json';

/** A laptop's short screen (1280×800): the header gives up room, so the card fits above the fold. */
const SHORT_HEADER: string = 'lg:[@media(max-height:860px)]:h-[56px]';

export interface ScreenHeaderProps {
  /** A computer's logo is 30px high, a phone's 26px. */
  computer: boolean;
  /** Whether the logo goes to the first screen. */
  logoIsLink: boolean;
  aside: ReactNode;
}

export function ScreenHeader({ computer, logoIsLink, aside }: ScreenHeaderProps): JSX.Element {
  const logo: JSX.Element = <CitadelLogo variant="horizontal" height={computer ? 30 : 26} className="shrink-0" />;
  return (
    <header className={`flex shrink-0 items-center md:h-[76px] ${aside === null ? 'justify-center md:justify-start' : 'flex-wrap justify-between gap-x-[12px]'} ${SHORT_HEADER} print:hidden`}>
      {logoIsLink ? (
        <Link to={ROUTE_PATHS.landing} aria-label={`${BRAND_NAME} home`} className="rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {logo}
        </Link>
      ) : logo}
      {aside}
    </header>
  );
}

/** The header's way back to the first screen. */
export function HomeLink({ children }: { children: string }): JSX.Element {
  return (
    <Link to={ROUTE_PATHS.landing} className="inline-flex min-h-[44px] items-center rounded-md px-[4px] text-[14px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </Link>
  );
}
