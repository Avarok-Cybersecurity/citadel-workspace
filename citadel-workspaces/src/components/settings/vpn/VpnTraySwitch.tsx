/**
 * "VPN" among the tools of a person's desktop: the switch of Settings → VPN, one press away. A press
 * turns it on with the account's own settings (lib/vpn/tray.ts oneClick), and asks only what Settings
 * would ask before a first use; where it cannot be turned on, a press opens Settings, which says why
 * and what to do. The switch is the setting; the dot and the word are the VPN as the agent reports it.
 */
import { useCallback, useId } from 'react';
import { useNavigate } from 'react-router-dom';
import type { VpnView } from 'citadel-internal-service-wasm-client';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { recovery } from '@/lib/recovery-route/recovery';
import { settingsPath } from '@/lib/settings/sections';
import { cn } from '@/lib/utils';
import type { VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { whyBlocked, type Blocked } from '@/lib/vpn/availability';
import { failureSentence, STATE_COPY, VPN_COPY } from '@/lib/vpn/copy';
import { noServerVpnSentence } from '@/lib/vpn/server-vpn';
import { describeState, type StateTone } from '@/lib/vpn/state';
import { oneClick, trayLine, type TrayLine } from '@/lib/vpn/tray';
import { useServerVpn, type ServerVpnHeld } from './use-server-vpn';
import { useVpn, type VpnFailed, type VpnHeld } from './use-vpn';
import { useVpnChange, type VpnChange } from './use-vpn-change';
import { VpnConsentDialog } from './VpnConsentDialog';

export interface VpnTraySwitchProps {
  account: bigint;
  workspace: string;
  managesNetwork: boolean;
  policyApi: VpnPolicyApi;
  hosted: boolean | null;
}

const DOT: Readonly<Record<StateTone, string>> = { neutral: 'bg-muted-foreground', good: 'bg-success', warn: 'bg-warning', bad: 'bg-destructive' };

export function VpnTraySwitch({ account, workspace, managesNetwork, policyApi, hosted }: VpnTraySwitchProps): JSX.Element | null {
  const id: string = useId();
  const navigate: ReturnType<typeof useNavigate> = useNavigate();
  const resolveCid: () => Promise<bigint> = useCallback((): Promise<bigint> => Promise.resolve(account), [account]);
  const onFailed: VpnFailed = useCallback((reason, message, retry): void => {
    const description: string | undefined = reason === null ? message ?? undefined : failureSentence(reason, workspace);
    recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { retry(); } }), { title: VPN_COPY.failed, description });
  }, [workspace]);
  const held: VpnHeld = useVpn(resolveCid, onFailed);
  const serverVpn: ServerVpnHeld = useServerVpn(policyApi);
  const change: VpnChange = useVpnChange(held, workspace);
  if (held.view === null) return null;
  const view: VpnView = held.view;
  const on: boolean = view.settings.enabled;
  const blocked: Blocked | null = on ? null : whyBlocked({ support: view.support, offeredCount: view.offered.length, serverVpn: serverVpn.server, hosted, workspace, managesNetwork, refusal: held.refusal });
  const line: TrayLine = trayLine(describeState(view.status, view.offered, {
    workspace, onlyNetworks: view.settings.send_through !== 'All', nowMs: Date.now(), receivedAtMs: held.receivedAtMs, rttMs: null, noServerVpn: noServerVpnSentence(serverVpn.server, { hosted, managesNetwork }),
  }), blocked?.sentence ?? null);
  const toSettings = (): void => { void navigate(settingsPath('vpn', true)); };
  const press = (enabled: boolean): void => {
    if (!enabled) held.update({ ...view.settings, enabled: false });
    else if (blocked !== null) toSettings();
    else change.save(view, oneClick(view, workspace));
  };
  return (
    <div className="desk-vpn flex flex-none items-center gap-[6px]" title={line.says} data-testid="desk-vpn" data-tone={line.tone}>
      <span aria-hidden className={cn('h-[8px] w-[8px] flex-none rounded-full ring-1 ring-background', DOT[line.tone])} />
      {/* A phone's foot has no width for the word beside the name, so it stands under it. */}
      <span className="flex flex-col md:flex-row md:items-center md:gap-[6px]">
        <Label htmlFor={id} className="cursor-pointer text-[13px] font-medium text-inherit">{VPN_COPY.title}</Label>
        {line.word !== null && <span className="max-w-[110px] truncate text-[11px] leading-[14px] md:text-[12px]" data-testid="desk-vpn-word">{line.word}</span>}
      </span>
      <Switch id={id} aria-describedby={`${id}-says`} checked={on} disabled={held.saving} onCheckedChange={press} />
      <span id={`${id}-says`} role="status" aria-live="polite" className="sr-only">{STATE_COPY.announce(line.says, null)}</span>
      <VpnConsentDialog subject={change.asking?.subject ?? null} agreeing={held.saving} onChooseAnother={toSettings}
        onAgree={change.agree} onRecordsOff={change.recordsOff} onCancel={change.dismiss} />
    </div>
  );
}
