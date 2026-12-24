/**
 * Protection (10 §10.2): the kill switch, in plain words and on unless turned off (17-decisions.md
 * #7), and the DNS the server granted, read-only so it can be checked.
 */
import type { VpnSettings } from 'citadel-internal-service-wasm-client';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { VPN_COPY } from '@/lib/vpn/copy';
import { SETTING_GROUP_HEADING, SETTING_ROW } from '../setting-row';

interface Props {
  settings: VpnSettings;
  resolvers: readonly string[];
  saving: boolean;
  onChange: (next: Partial<VpnSettings>) => void;
}

export function VpnProtectionRows({ settings, resolvers, saving, onChange }: Props): JSX.Element {
  return (
    <>
      <h2 className={SETTING_GROUP_HEADING}>{VPN_COPY.protection}</h2>
      <div className={SETTING_ROW} data-testid="vpn-kill-switch">
        <div className="min-w-0 space-y-[2px]">
          <Label htmlFor="vpn-block" className="cursor-pointer font-medium">{VPN_COPY.killSwitch}</Label>
          <p className="text-xs text-muted-foreground">{VPN_COPY.killSwitchWhy}</p>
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
    </>
  );
}
