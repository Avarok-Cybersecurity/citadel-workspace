/**
 * Citadel's own traffic and the VPN (10 §10.2): the switch that sends it through too, and, beside
 * the VPN's own switch, who can see this computer's address. The agent says whether the system can
 * do it and whether the address is seen; an agent that says nothing of it is shown nothing.
 */
import type { VpnAddressSeen, VpnView } from 'citadel-internal-service-wasm-client';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { ADDRESS_SEEN_COPY, OWN_TRAFFIC_COPY } from '@/lib/vpn/own-traffic-copy';
import { SETTING_ROW } from '../setting-row';

const NOTICE_ID: string = 'vpn-address-seen';
const WHY_ID: string = 'vpn-own-traffic-why';

const seenBy = (view: VpnView): VpnAddressSeen | null => view.own_traffic?.address_seen ?? null;

/** What describes the VPN's own switch: the notice, while there is one. */
export const addressNoticeId = (view: VpnView): string | undefined => (seenBy(view) === null ? undefined : NOTICE_ID);

export function VpnAddressNotice({ view }: { view: VpnView }): JSX.Element | null {
  const seen: VpnAddressSeen | null = seenBy(view);
  if (seen === null) return null;
  return <p id={NOTICE_ID} className="text-sm text-foreground" data-testid="vpn-address-seen">{ADDRESS_SEEN_COPY[seen]}</p>;
}

interface Props {
  view: VpnView;
  saving: boolean;
  onChange: (next: { include_citadel: boolean }) => void;
}

export function VpnOwnTrafficRow({ view, saving, onChange }: Props): JSX.Element | null {
  if (!view.own_traffic) return null;
  const can: boolean = view.own_traffic.can_include;
  const included: boolean = view.settings.include_citadel === true;
  return (
    <div className={SETTING_ROW} data-testid="vpn-own-traffic">
      <div className="min-w-0 space-y-[2px]">
        <Label htmlFor="vpn-own-traffic-switch" className="cursor-pointer font-medium">{OWN_TRAFFIC_COPY.label}</Label>
        <div id={WHY_ID} className="space-y-[2px] text-xs text-muted-foreground">
          {can
            ? <><p>{OWN_TRAFFIC_COPY.what}</p><p>{OWN_TRAFFIC_COPY.limits}</p></>
            : <p>{OWN_TRAFFIC_COPY.cannot}</p>}
        </div>
      </div>
      <Switch id="vpn-own-traffic-switch" aria-describedby={WHY_ID} checked={can && included} disabled={!can || saving}
        onCheckedChange={(include_citadel: boolean): void => onChange({ include_citadel })} />
    </div>
  );
}
