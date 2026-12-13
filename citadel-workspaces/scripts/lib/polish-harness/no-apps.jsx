/**
 * The workspace's apps with nothing installed, around a whole chat or the Scratchpad: a
 * conversation's app tabs read the workspace root's environment, and these scenarios have none.
 */
import { AppZoneContext } from '@/components/office/app-zone/app-zone-environment';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { rootZoneEnv } from '@/test/root-zone-env';

export function NoApps({ me, children }) {
  const env = rootZoneEnv(new FakeAppsKernel({ me, visible: [], hidden: [], installs: [], permissions: new Set(), disabled: new Set() }), me);
  return <AppZoneContext.Provider value={env}>{children}</AppZoneContext.Provider>;
}
