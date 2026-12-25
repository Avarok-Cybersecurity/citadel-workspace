/**
 * The notification designer bound to this tab's account, this workspace's roster and this
 * browser's rule store (lib/push/wake-display.ts). Loaded only when the Notifications tab opens.
 * Whom it designs for is wake-designer-target.ts.
 */
import { useMemo } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useTabIdentity } from '@/hooks/use-tab-identity';
import { loadWakeDisplay, type WakeDisplayCore, type WakeRulesStore } from '@/lib/push/wake-display';
import type { TabIdentity } from '@/lib/tab-identity';
import type { WakeDisplayIO } from './useWakeDisplayRules';
import { WakeDisplaySection } from './WakeDisplaySection';
import { wakeDesignerTarget, type WakeDesignerTarget } from './wake-designer-target';

const browserWakeDisplay: WakeDisplayIO = {
  core: (): Promise<WakeDisplayCore> => loadWakeDisplay(document, globalThis),
  store: (core: WakeDisplayCore): WakeRulesStore => core.indexedDbStore(indexedDB),
};

export default function WakeDisplaySettings(): JSX.Element | null {
  const { state } = useWorkspace();
  const me: TabIdentity | null = useTabIdentity();
  const target: WakeDesignerTarget = useMemo(() => wakeDesignerTarget(state, me?.username), [state, me?.username]);
  if (target.kind === 'not-loaded') return null;
  if (target.kind === 'unsigned') {
    return <p className="text-sm text-muted-foreground" data-testid="wake-display-unsigned">This workspace&rsquo;s server does not send signed notifications, so there is nothing to choose here.</p>;
  }
  return <WakeDisplaySection io={browserWakeDisplay} server={target.server} account={target.account} people={target.people} />;
}
