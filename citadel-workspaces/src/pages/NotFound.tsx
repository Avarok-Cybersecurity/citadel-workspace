import { useEffect } from 'react';
import { useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { ArrowLeft, RotateCw } from 'lucide-react';
import { CARD_TITLE, CARD_WIDTH } from '@/components/first-screen/ScreenCard';
import { SignedOutCardPage } from '@/components/first-screen/SignedOutPage';
import { Button } from '@/components/ui/button';
import { debugLog } from '@/lib/debug-config';
import type { UnknownRoute } from '@/pages/unknown-route-state';
import { useNewerBuildForUnknownRoute, type UnknownRouteState } from '@/pages/use-newer-build-for-unknown-route';

const BUTTON: string = 'h-[44px] gap-[8px] rounded-[10px] text-[14px] font-semibold';
const BODY: string = 'text-[14px] leading-[20px] text-muted-foreground';

/** While a newer build may still have the page: what is being done about it, and never "404". */
function Waiting({ title, body }: { title: string; body: string }): JSX.Element {
  return (
    <div data-testid="not-found-waiting">
      <h1 className={`flex items-center gap-[10px] ${CARD_TITLE}`}><span className="sign-in-mark" aria-hidden="true" />{title}</h1>
      <p className={`mt-[8px] ${BODY}`}>{body}</p>
    </div>
  );
}

const DETAIL: Readonly<Record<Extract<UnknownRoute, 'held' | 'missing' | 'unknown'>, string>> = {
  held: 'A newer version of Citadel is out and may have it. It loads by itself once nothing would be lost by reloading.',
  missing: 'Check the address, or go back to the start.',
  unknown: 'Citadel could not check for a newer version, which may have it. Check your connection, then reload.',
};

function Content({ route, reload, home }: UnknownRouteState & { home: () => void }): JSX.Element {
  if (route === 'asking') return <Waiting title="Looking for this page" body="Checking whether a newer version of Citadel has it." />;
  if (route === 'loading') return <Waiting title="Loading a newer version" body="This page opens by itself when the newer version of Citadel is ready." />;
  const mayLoad: boolean = route !== 'missing';
  return (
    <div className="flex flex-col gap-[20px] text-center">
      <div>
        <h1 className="text-[44px] font-bold leading-[1.08] text-primary-accent">404</h1>
        <p className="mt-[8px] text-[16px] font-semibold leading-[24px] text-foreground">There is no page at this address</p>
        <p data-testid="not-found-detail" data-route={route} className={`mt-[4px] ${BODY}`}>{DETAIL[route]}</p>
      </div>
      <div className="flex flex-col gap-[8px]">
        <Button onClick={home} variant={mayLoad ? 'secondary' : 'default'} className={BUTTON}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Return to home</Button>
        <Button onClick={reload} variant={mayLoad ? 'default' : 'secondary'} className={BUTTON}><RotateCw className="h-4 w-4" aria-hidden="true" />Reload</Button>
      </div>
    </div>
  );
}

export default function NotFound(): JSX.Element {
  const { pathname } = useLocation();
  const navigate: NavigateFunction = useNavigate();
  const state: UnknownRouteState = useNewerBuildForUnknownRoute(pathname);
  useEffect(() => { debugLog('NotFound', 'No route for', pathname); }, [pathname]);
  return (
    <SignedOutCardPage label="Page" width={CARD_WIDTH} logoIsLink={false} aside={null}>
      {/* Standing before its text changes, so each step and its outcome is announced. */}
      <div aria-live="polite" aria-busy={state.route === 'asking' || state.route === 'loading'}>
        <Content {...state} home={(): void => { void navigate('/'); }} />
      </div>
    </SignedOutCardPage>
  );
}
