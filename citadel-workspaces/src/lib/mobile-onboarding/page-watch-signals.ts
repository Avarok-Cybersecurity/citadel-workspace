/**
 * The installed-agent watch's signals, read from this page: the loopback permission, whether the
 * page is in front, and whether the device is online. The watch itself (installed-agent-watch.ts)
 * never touches the browser.
 */
import { networkOnline, pageVisibility } from '@/lib/browser-signals';
import { pageLoopbackDials, readLoopbackAccess, type LoopbackAccessReading } from '@/lib/loopback-permission';
import { reloadPage } from '@/lib/chat/draft-handoff';
import type { InstalledAgentWatchDeps, WatchPermission } from './installed-agent-watch';

// The watch itself, through here: resolve-agent-transport.ts loads this module only where a watch runs.
export { watchForInstalledAgent } from './installed-agent-watch';

/** Gated when the browser has a loopback permission to hear; ungated when it has none. */
export function watchPermissionOf(reading: LoopbackAccessReading): WatchPermission {
  const status: PermissionStatus | null = reading.status;
  if (status === null) return { kind: 'ungated' };
  return {
    kind: 'gated',
    read: (): PermissionState => status.state,
    subscribe: (listener: () => void): (() => void) => {
      status.addEventListener('change', listener);
      return (): void => status.removeEventListener('change', listener);
    },
  };
}

export type PageWatchSignals = Pick<InstalledAgentWatchDeps, 'permission' | 'visible' | 'online' | 'actionOnGrant' | 'reload'>;

export async function pageWatchSignals(): Promise<PageWatchSignals> {
  return {
    permission: watchPermissionOf(await readLoopbackAccess(navigator.permissions)),
    visible: pageVisibility(document),
    online: networkOnline(window),
    actionOnGrant: () => pageLoopbackDials.actionOnGrant(),
    reload: reloadPage,
  };
}
