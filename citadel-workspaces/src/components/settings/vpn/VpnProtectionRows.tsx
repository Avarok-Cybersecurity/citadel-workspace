/**
 * Protection (10 §10.2): the kill switch, in plain words and on unless turned off (17-decisions.md
 * #7), the DNS the server granted, and whether IPv6 is carried or blocked once a tunnel is up, both
 * read-only so they can be checked.
 */
import type { VpnFamilies, VpnSettings } from 'citadel-internal-service-wasm-client';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { FAMILIES_COPY, VPN_COPY } from '@/lib/vpn/copy';
import { holdWords } from '@/lib/vpn/duration';
import { SETTING_GROUP_HEADING, SETTING_ROW } from '../setting-row';

interface Props {
  settings: VpnSettings;
  resolvers: readonly string[];
  /** Null while no tunnel is up: nothing is said until it is known. */
  families: VpnFamilies | null;
  /** How long blocking outlasts Citadel itself stopping (VpnView.kill_switch_hold_secs). */
  holdSecs: number;
  /** Named in the hold line: a sign-out because it could not be reached also ends blocking (10 §10.2). */
  workspace: string;
  server: string;
  saving: boolean;
  onChange: (next: Partial<VpnSettings>) => void;
}

export function VpnProtectionRows({ settings, resolvers, families, holdSecs, workspace, server, saving, onChange }: Props): JSX.Element {
  return (
    <>
      <h2 className={SETTING_GROUP_HEADING}>{VPN_COPY.protection}</h2>
      <div className={SETTING_ROW} data-testid="vpn-kill-switch">
        <div className="min-w-0 space-y-[2px]">
          <Label htmlFor="vpn-block" className="cursor-pointer font-medium">{VPN_COPY.killSwitch}</Label>
          <p className="text-xs text-muted-foreground">{VPN_COPY.killSwitchWhy}</p>
          <p className="text-xs text-muted-foreground" data-testid="vpn-kill-switch-hold">{VPN_COPY.killSwitchHold(holdWords(holdSecs), workspace)}</p>
        </div>
        <Switch id="vpn-block" checked={settings.block_when_dropped} disabled={saving}
          onCheckedChange={(block_when_dropped: boolean): void => onChange({ block_when_dropped })} />
      </div>
      <div className={SETTING_ROW} data-testid="vpn-dns">
        <p className="text-sm font-medium">{VPN_COPY.dns}</p>
        <p className="min-w-0 break-words text-right text-sm tabular-nums text-muted-foreground">
          {resolvers.length === 0 ? VPN_COPY.dnsNone : VPN_COPY.dnsGranted(resolvers.join(', '))}
        </p>
      </div>
      {families !== null && (
        <div className={SETTING_ROW} data-testid="vpn-ipv6">
          <p className="text-sm font-medium">{FAMILIES_COPY.title}</p>
          <p className="min-w-0 break-words text-right text-sm text-muted-foreground">
            {families === 'Both' ? FAMILIES_COPY.Both : FAMILIES_COPY.Ipv4WithIpv6Blocked(server)}
          </p>
        </div>
      )}
    </>
  );
}
