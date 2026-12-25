/**
 * Settings → Volunteer → General, under Volunteer Mode (10 §10.8): "VPN relay", off unless turned
 * on, disabled while Volunteer Mode is off. Saved as `mode.vpn_relay` with the rest of the
 * volunteer settings (VolunteerPage).
 */
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { VOLUNTEER_VPN_COPY } from '@/lib/vpn/copy';
import { SETTING_BLOCK } from '../setting-row';

export interface VolunteerVpnRelayRowProps {
  on: boolean;
  volunteering: boolean;
  saving: boolean;
  onChange: (on: boolean) => void;
}

export function VolunteerVpnRelayRow({ on, volunteering, saving, onChange }: VolunteerVpnRelayRowProps): JSX.Element {
  return (
    <div className={SETTING_BLOCK} data-testid="volunteer-vpn-relay" data-on={on && volunteering}>
      <div className="flex items-start justify-between gap-[16px]">
        <div className="min-w-0 space-y-[4px]">
          <Label htmlFor="volunteer-vpn-relay" className="cursor-pointer font-medium text-foreground">{VOLUNTEER_VPN_COPY.title}</Label>
          <p className="text-xs text-muted-foreground">{VOLUNTEER_VPN_COPY.what}</p>
          {!volunteering && <p className="text-xs text-muted-foreground" data-testid="volunteer-vpn-relay-needs">{VOLUNTEER_VPN_COPY.needsVolunteer}</p>}
        </div>
        <Switch id="volunteer-vpn-relay" checked={on && volunteering} disabled={!volunteering || saving} onCheckedChange={onChange} />
      </div>
    </div>
  );
}
