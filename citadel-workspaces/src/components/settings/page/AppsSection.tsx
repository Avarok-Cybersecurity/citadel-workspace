import { LayoutGrid } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { openAppStore } from '@/lib/citadel-apps/app-store-request';
import { SETTING_ROW } from '../setting-row';

/**
 * Settings, Apps: the way into the workspace's apps. The list itself is the App Store page, which a
 * space's "+" and an app link also open, so it is opened from here and not copied.
 */
export function AppsSection(): JSX.Element {
  return (
    <div className={SETTING_ROW} data-testid="settings-apps">
      <div className="min-w-0">
        <p className="text-sm font-medium">Browse and manage apps</p>
        <p className="text-xs text-muted-foreground">See what is installed, add an app for yourself, and, if your role allows it, for a space or everyone.</p>
      </div>
      <Button variant="outline" className="min-h-[36px] shrink-0 gap-2 max-md:min-h-[44px]" onClick={(): void => openAppStore({ kind: 'browse' })} data-testid="settings-open-apps">
        <LayoutGrid className="h-4 w-4" aria-hidden="true" />Open apps
      </Button>
    </div>
  );
}
