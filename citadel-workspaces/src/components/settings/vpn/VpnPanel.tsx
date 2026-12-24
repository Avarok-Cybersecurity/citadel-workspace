/**
 * Settings → VPN, top to bottom (10 §10.2): the switch, who handles the traffic, the live path,
 * Routing, Protection, and Advanced closed. Drawn from the view the agent answered with; nothing
 * until it has. A read that failed says so where the rows would be; a refusal to read (an agent
 * built without VPN answers NotBuilt) says its sentence instead of the rows.
 */
import { useCallback, useRef } from 'react';
import type { VpnFailureReason, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';
import type { TopologyGraph } from '@/lib/network-path/model';
import { failureSentence, VPN_COPY } from '@/lib/vpn/copy';
import { SETTING_BLOCK } from '../setting-row';
import { useVpn, type VpnHeld } from './use-vpn';
import { VpnSwitchRow } from './VpnSwitchRow';
import { VpnServerSelect } from './VpnServerSelect';
import { VpnPathCard } from './VpnPathCard';
import { VpnRoutingRows } from './VpnRoutingRows';
import { VpnProtectionRows } from './VpnProtectionRows';
import { VpnAdvanced } from './VpnAdvanced';

export interface VpnPanelProps {
  resolveCid: () => Promise<bigint | null>;
  workspace: string;
  /** Holds ManageNetwork: told where to add a server when none is offered. */
  managesNetwork: boolean;
  /** The session's network graph (lib/network-path/session-network.ts); null until the agent sent one. */
  graph: TopologyGraph | null;
}

export function VpnPanel({ resolveCid, workspace, managesNetwork, graph }: VpnPanelProps): JSX.Element | null {
  const update: React.MutableRefObject<(next: VpnSettings) => void> = useRef<(next: VpnSettings) => void>((): void => undefined);
  // A refusal is said in the row as what to do; only a request that never got an answer is a toast,
  // whose retry sends what was attempted through the hook's latest update.
  const onFailed: (reason: VpnFailureReason | null, message: string | null, attempted: VpnSettings) => void = useCallback((reason: VpnFailureReason | null, message: string | null, attempted: VpnSettings): void => {
    if (reason !== null) return;
    recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { update.current(attempted); } }), { title: VPN_COPY.failed, description: message ?? undefined });
  }, []);
  const held: VpnHeld = useVpn(resolveCid, onFailed);
  update.current = held.update;
  const serverSelect: React.RefObject<HTMLSelectElement> = useRef<HTMLSelectElement>(null);

  if (held.error !== null) {
    return <RecoveryNotice recovery={recovery('panel.unreadable', { retry: async (): Promise<void> => { held.reread(); } })} message={held.error} />;
  }
  if (held.view === null) {
    if (held.refusal === null) return null;
    return <p className={SETTING_BLOCK + ' text-sm text-muted-foreground'} data-testid="vpn-refused">{failureSentence(held.refusal, workspace)}</p>;
  }
  const view: VpnView = held.view;
  const set = (next: Partial<VpnSettings>): void => held.update({ ...view.settings, ...next });
  return (
    <div className="min-w-0" data-testid="vpn-panel">
      <VpnSwitchRow view={view} held={held} workspace={workspace} managesNetwork={managesNetwork} graph={graph}
        onEnabled={(enabled: boolean): void => set({ enabled })} onChooseAnother={(): void => serverSelect.current?.focus()} />
      <VpnServerSelect ref={serverSelect} view={view} workspace={workspace} disabled={held.saving} onChoose={(server): void => set({ server })} />
      <VpnPathCard view={view} graph={graph} />
      <VpnRoutingRows settings={view.settings} saving={held.saving} onChange={set} />
      <VpnProtectionRows settings={view.settings} resolvers={view.status.resolvers} saving={held.saving} onChange={set} />
      <VpnAdvanced view={view} graph={graph} saving={held.saving} onChange={set} />
    </div>
  );
}
