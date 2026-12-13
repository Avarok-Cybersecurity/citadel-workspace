/**
 * A place's content with its app side panel: the one exception to "no right sidebar", and only
 * for an app whose manifest declares it and whose installer kept it on. On a desktop it stands
 * beside the content; below md it is a sheet under it. Either way it is in the flow, never over
 * the content, so it cannot cover the messages or the composer. It can be collapsed to a 44px
 * strip and closed; with no app to hold, the content is drawn exactly as without it.
 */
import type { ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { PlacedApp } from '@/lib/citadel-apps/place-surfaces';
import type { PlaceSurfaces } from './use-place-surfaces';

interface PlaceWithPanelProps {
  surfaces: PlaceSurfaces;
  /** The app running in the panel (AppTabPane, under its own tab id). */
  renderApp: (app: PlacedApp) => ReactNode;
  children: ReactNode;
}

const ICON: string = 'h-[44px] w-[44px] shrink-0 p-0';

export function PlaceWithPanel({ surfaces, renderApp, children }: PlaceWithPanelProps): JSX.Element {
  const app: PlacedApp | null = surfaces.showing;
  if (app === null) return <>{children}</>;
  const { collapsed, dispatch, panel } = surfaces;
  const name: string = app.manifest.name;
  return (
    <div className="flex h-full min-h-0 w-full flex-col md:flex-row" data-testid="place-with-panel">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="place-content">{children}</div>
      <aside
        aria-label={`${name}, side panel`}
        data-testid="app-side-panel" data-app-id={app.manifest.id} data-collapsed={collapsed}
        className={`flex min-h-0 shrink-0 flex-col border-border bg-card text-card-foreground max-md:border-t md:border-l ${collapsed ? 'max-md:h-[44px] md:w-[44px]' : 'max-md:h-[45%] md:w-[360px]'}`}
      >
        <div className={`flex shrink-0 items-center gap-[4px] ${collapsed ? 'md:flex-col' : 'border-b border-border px-[4px]'}`}>
          {collapsed ? (
            <Button variant="ghost" className={ICON} onClick={(): void => dispatch({ kind: 'expand' })} aria-label={`Show ${name}`} data-testid="app-side-panel-expand">
              <ChevronLeft className="h-[18px] w-[18px] max-md:hidden" aria-hidden="true" /><ChevronUp className="h-[18px] w-[18px] md:hidden" aria-hidden="true" />
            </Button>
          ) : (
            <>
              {panel.length > 1 ? (
                <select
                  className="min-h-[44px] min-w-0 flex-1 truncate bg-transparent px-[8px] text-sm font-medium text-foreground"
                  aria-label="App in the side panel" value={app.manifest.id} data-testid="app-side-panel-switch"
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>): void => dispatch({ kind: 'open', appId: e.target.value })}
                >
                  {panel.map((a: PlacedApp) => <option key={a.manifest.id} value={a.manifest.id}>{a.manifest.name}</option>)}
                </select>
              ) : <h2 className="min-w-0 flex-1 truncate px-[8px] text-sm font-medium text-foreground">{name}</h2>}
              <Button variant="ghost" className={ICON} onClick={(): void => dispatch({ kind: 'collapse' })} aria-label={`Collapse ${name}`} data-testid="app-side-panel-collapse">
                <ChevronRight className="h-[18px] w-[18px] max-md:hidden" aria-hidden="true" /><ChevronDown className="h-[18px] w-[18px] md:hidden" aria-hidden="true" />
              </Button>
              <Button variant="ghost" className={ICON} onClick={(): void => dispatch({ kind: 'close', appId: app.manifest.id })} aria-label={`Close ${name}`} data-testid="app-side-panel-close">
                <X className="h-[18px] w-[18px]" aria-hidden="true" />
              </Button>
            </>
          )}
        </div>
        {/* Collapsed, the app stays mounted (its state kept) but takes no room. */}
        <div className={`min-h-0 flex-1 overflow-auto ${collapsed ? 'hidden' : 'flex flex-col'}`}>{renderApp(app)}</div>
      </aside>
    </div>
  );
}
