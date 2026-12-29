/**
 * Settings → VPN, top to bottom (10 §10.2): the switch, who handles the traffic, the live path,
 * Routing, Protection, and Advanced closed. Drawn from the view the agent answered with; nothing
 * until it has. A read that failed says so where the rows would be; a refusal to read (an agent
 * built without VPN answers NotBuilt) says its sentence instead of the rows.
 *
 * A change that needs consent (lib/vpn/consent.ts) first opens the dialog; agreeing asks the agent
 * to record it, and only then is the change sent. Not agreeing sends nothing.
 */
import { useCallback, useRef, useState } from 'react';
import type { VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';
import type { TopologyGraph } from '@/lib/network-path/model';
import { failureSentence, VPN_COPY } from '@/lib/vpn/copy';
import { agreeAction, consentDue, consentsGiven, serversToAnnounce, withdrawAction, type ConsentSubject } from '@/lib/vpn/consent';
import { livePath, standsForMs, type LivePath } from '@/lib/vpn/live';
import { serverLabel } from '@/lib/vpn/state';
import { SETTING_BLOCK } from '../setting-row';
import type { VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { useServerVpn, type ServerVpnHeld } from './use-server-vpn';
import { useReportStanding } from './use-report-standing';
import { useVpn, type VpnFailed, type VpnHeld } from './use-vpn';
import { VpnSwitchRow } from './VpnSwitchRow';
import { VpnServerSelect } from './VpnServerSelect';
import { VpnPathCard } from './VpnPathCard';
import { VpnRoutingRows } from './VpnRoutingRows';
import { VpnOwnTrafficRow } from './VpnOwnTraffic';
import { VpnProtectionRows } from './VpnProtectionRows';
import { VpnAdvanced } from './VpnAdvanced';
import { VpnConsentDialog } from './VpnConsentDialog';
import { VpnNewServerNotice } from './VpnNewServerNotice';
import { VpnConsentsGiven } from './VpnConsentsGiven';

export interface VpnPanelProps {
  resolveCid: () => Promise<bigint | null>;
  workspace: string;
  /** Holds ManageNetwork: told where to add a server when none is offered. */
  managesNetwork: boolean;
  /** The workspace server's own answers about VPN; null until the session is known. */
  policyApi: VpnPolicyApi | null;
  /** Hosted by Citadel; null while the address is not known. */
  hosted: boolean | null;
  /** The session's network graph (lib/network-path/session-network.ts); null until the agent sent one. */
  graph: TopologyGraph | null;
}

export function VpnPanel({ resolveCid, workspace, managesNetwork, policyApi, hosted, graph }: VpnPanelProps): JSX.Element | null {
  // A refusal is said in the row as what to do; only a request that never got an answer is a toast,
  // whose retry sends the same request again.
  const onFailed: VpnFailed = useCallback((reason, message, retry): void => {
    if (reason !== null) return;
    recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { retry(); } }), { title: VPN_COPY.failed, description: message ?? undefined });
  }, []);
  const held: VpnHeld = useVpn(resolveCid, onFailed);
  const serverVpn: ServerVpnHeld = useServerVpn(policyApi);
  const standing: boolean = useReportStanding(held.receivedAtMs, held.view === null ? null : standsForMs(held.view.status));
  const serverSelect: React.RefObject<HTMLSelectElement> = useRef<HTMLSelectElement>(null);
  const [asking, setAsking] = useState<{ subject: ConsentSubject; next: VpnSettings } | null>(null);

  if (held.error !== null) {
    return <RecoveryNotice recovery={recovery('panel.unreadable', { retry: async (): Promise<void> => { held.reread(); } })} message={held.error} />;
  }
  if (held.view === null) {
    if (held.refusal === null) return null;
    return <p className={SETTING_BLOCK + ' text-sm text-muted-foreground'} data-testid="vpn-refused">{failureSentence(held.refusal, workspace)}</p>;
  }
  const view: VpnView = held.view;
  const path: LivePath = livePath(view.status, standing);
  const set = (change: Partial<VpnSettings>): void => {
    const next: VpnSettings = { ...view.settings, ...change };
    const subject: ConsentSubject | null = consentDue(view, next, workspace);
    if (subject === null) held.update(next);
    else setAsking({ subject, next });
  };
  const agree = (): void => {
    if (asking === null) return;
    held.act(agreeAction(asking.subject), (ok: boolean): void => { setAsking(null); if (ok) held.update(asking.next); });
  };
  return (
    <div className="min-w-0" data-testid="vpn-panel">
      <VpnSwitchRow view={view} held={held} workspace={workspace} managesNetwork={managesNetwork} serverVpn={serverVpn} hosted={hosted} graph={graph} path={path}
        onEnabled={(enabled: boolean): void => set({ enabled })} onChooseAnother={(): void => serverSelect.current?.focus()}
        onAct={(action): void => held.act(action, null)} />
      <VpnNewServerNotice servers={serversToAnnounce(view)} busy={held.saving} onAllow={(cid: bigint): void => held.act({ AcknowledgeNewServer: { cid } }, null)} />
      <VpnServerSelect ref={serverSelect} view={view} workspace={workspace} disabled={held.saving} onChoose={(server): void => set({ server })} />
      <VpnConsentsGiven given={consentsGiven(view, workspace)} busy={held.saving} onWithdraw={(subject: ConsentSubject): void => held.act(withdrawAction(subject), null)} />
      <VpnPathCard view={view} graph={graph} path={path} />
      <VpnRoutingRows settings={view.settings} saving={held.saving} onChange={set} />
      <VpnOwnTrafficRow view={view} saving={held.saving} onChange={set} />
      <VpnProtectionRows settings={view.settings} resolvers={view.status.resolvers} families={view.families} holdSecs={view.kill_switch_hold_secs}
        server={serverLabel(view.offered, view.status.server) ?? VPN_COPY.aServer} saving={held.saving} onChange={set} />
      <VpnAdvanced view={view} graph={graph} path={path} saving={held.saving} onChange={set} />
      <VpnConsentDialog subject={asking?.subject ?? null} agreeing={held.saving} onAgree={agree} onCancel={(): void => setAsking(null)} />
    </div>
  );
}
