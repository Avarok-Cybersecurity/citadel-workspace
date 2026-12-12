/**
 * A space's top-bar apps: a button in the bar for each app whose installer kept `top_bar` on,
 * opening the app in the side panel. On a desktop the buttons stand in the bar beside the calls;
 * below md they are rows in "More actions" instead, so the bar keeps its room for the name.
 */
import { useContext, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { PlacedApp } from '@/lib/citadel-apps/place-surfaces';
import { OfficeBarContext, type OfficeBar } from '@/components/office/office-header-slot';
import type { MoreAction } from '@/components/office/OfficeMoreMenu';
import type { PlaceSurfaces } from './use-place-surfaces';

export function TopBarApps({ surfaces }: { surfaces: PlaceSurfaces }): JSX.Element | null {
  const bar: OfficeBar | null = useContext(OfficeBarContext);
  const { topBar, dispatch } = surfaces;
  const actions: readonly MoreAction[] = useMemo((): MoreAction[] => topBar.map((a: PlacedApp): MoreAction => ({
    key: `app-${a.manifest.id}`, label: `Open ${a.manifest.name}`, icon: AppWindow, phoneOnly: true,
    run: (): void => dispatch({ kind: 'open', appId: a.manifest.id }),
  })), [topBar, dispatch]);
  const setAppActions: ((actions: readonly MoreAction[]) => void) | undefined = bar?.setAppActions;
  useEffect((): (() => void) | undefined => {
    if (setAppActions === undefined) return undefined;
    setAppActions(actions);
    return (): void => setAppActions([]);
  }, [setAppActions, actions]);
  if (bar === null || bar.apps === null || topBar.length === 0) return null;
  return createPortal(
    <>
      {topBar.map((a: PlacedApp) => (
        <Button
          key={a.manifest.id} variant="ghost" className="h-[44px] max-w-[160px] gap-[6px] px-[10px] text-foreground/80 hover:bg-primary-accent/15 hover:text-foreground"
          onClick={(): void => dispatch({ kind: 'open', appId: a.manifest.id })} data-testid="app-top-bar-button" data-app-id={a.manifest.id}
        >
          <AppWindow className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate">{a.manifest.name}</span>
        </Button>
      ))}
    </>,
    bar.apps,
  );
}
