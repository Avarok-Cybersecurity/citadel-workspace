/**
 * Settings → VPN, top to bottom (10 §10.2): the switch, who handles the traffic, the live path,
 * Routing, Protection, and Advanced closed. Drawn from the view the agent answered with; nothing
 * until it has. A read that failed says so where the rows would be; a refusal to read (an agent
 * built without VPN answers NotBuilt) says its sentence instead of the rows.
 *
 * A change that needs consent (lib/vpn/consent.ts) first opens the dialog; agreeing asks the agent
 * to record it, and only when nothing else is owed is the change sent. Not agreeing sends nothing.
 */
import { useCallback, useRef, useState } from 'react';
import type { VpnAction, VpnRecordsChoice, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';
import type { TopologyGraph } from '@/lib/network-path/model';
import { failureSentence, VPN_COPY } from '@/lib/vpn/copy';
import { agreeAction, consentDue, consentsGiven, recordsSubject, serversToAnnounce, withdrawAction, type ConsentSubject, type GivenSubject } from '@/lib/vpn/consent';
import { livePath, standsForMs, type LivePath } from '@/lib/vpn/live';
import { agreedTo, dueAfter, type RecordsDue } from '@/lib/vpn/records';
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
import { VpnRecordsRow } from './VpnRecordsRow';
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

/** What the dialog asks, what agreeing sends, and the settings saved after it; null: nothing is. */
interface Asking { subject: ConsentSubject; agree: VpnAction; next: VpnSettings | null }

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
  const [asking, setAsking] = useState<Asking | null>(null);

  if (held.error !== null) {
    return <RecoveryNotice recovery={recovery('panel.unreadable', { retry: async (): Promise<void> => { held.reread(); } })} message={held.error} />;
  }
  if (held.view === null) {
    if (held.refusal === null) return null;
    return <p className={SETTING_BLOCK + ' text-sm text-muted-foreground'} data-testid="vpn-refused">{failureSentence(held.refusal, workspace)}</p>;
  }
  const view: VpnView = held.view;
  const path: LivePath = livePath(view.status, standing);
  const save = (now: VpnView, next: VpnSettings): void => {
    const subject: ConsentSubject | null = consentDue(now, next, workspace);
    setAsking(subject === null ? null : { subject, agree: agreeAction(subject), next });
    if (subject === null) held.update(next);
  };
  const set = (change: Partial<VpnSettings>): void => save(view, { ...view.settings, ...change });
  const answer = (action: VpnAction, next: VpnSettings | null): void => held.act(action, (now: VpnView | null): void => {
    if (now === null || next === null) setAsking(null); else save(now, next);
  });
  const chooseRecords = (choice: VpnRecordsChoice): void => {
    const due: RecordsDue | null = dueAfter(view, choice);
    const action: VpnAction = { ChooseRecords: { choice, agree_to: due === null ? null : agreedTo(due) } };
    if (due === null) held.act(action, null); else setAsking({ subject: recordsSubject(due), agree: action, next: null });
  };
  const server: string = serverLabel(view.offered, view.status.server) ?? VPN_COPY.aServer;
  return (
    <div className="min-w-0" data-testid="vpn-panel">
      <VpnSwitchRow view={view} held={held} workspace={workspace} managesNetwork={managesNetwork} serverVpn={serverVpn} hosted={hosted} graph={graph} path={path}
        onEnabled={(enabled: boolean): void => set({ enabled })} onChooseAnother={(): void => serverSelect.current?.focus()}
        onAct={(action): void => held.act(action, null)} onGoOn={(action): void => answer(action, { ...view.settings, enabled: true })} />
      <VpnNewServerNotice servers={serversToAnnounce(view)} choice={view.records.choice} busy={held.saving} onAllow={(cid: bigint): void => held.act({ AcknowledgeNewServer: { cid } }, null)} />
      <VpnServerSelect ref={serverSelect} view={view} workspace={workspace} disabled={held.saving} onChoose={(server): void => set({ server })} />
      <VpnConsentsGiven given={consentsGiven(view, workspace)} busy={held.saving} onWithdraw={(subject: GivenSubject): void => held.act(withdrawAction(subject), null)} />
      <VpnPathCard view={view} graph={graph} path={path} />
      <VpnRoutingRows settings={view.settings} saving={held.saving} onChange={set} />
      <VpnOwnTrafficRow view={view} saving={held.saving} onChange={set} />
      <VpnProtectionRows settings={view.settings} resolvers={view.status.resolvers} families={view.families}
        server={server} saving={held.saving} onChange={set}>
        <VpnRecordsRow records={view.records} server={server} saving={held.saving} onChoose={chooseRecords} />
      </VpnProtectionRows>
      <VpnAdvanced view={view} graph={graph} path={path} saving={held.saving} onChange={set} />
      <VpnConsentDialog subject={asking?.subject ?? null} agreeing={held.saving} chooser={serverSelect}
        onAgree={(): void => { if (asking !== null) answer(asking.agree, asking.next); }}
        onRecordsOff={(): void => { if (asking !== null) answer({ ChooseRecords: { choice: 'Off', agree_to: null } }, asking.next); }}
        onCancel={(): void => setAsking(null)} />
    </div>
  );
}
