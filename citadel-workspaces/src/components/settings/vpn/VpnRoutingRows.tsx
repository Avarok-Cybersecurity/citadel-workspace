/**
 * Routing (10 §10.2): all traffic or only the networks listed, and whether devices on the local
 * network stay reachable (on unless turned off). A network is typed as `addr/prefix`, IPv4 or IPv6;
 * the page checks its form and the agent checks it again before storing. Rows are 44px on a phone.
 */
import { useState } from 'react';
import { X } from 'lucide-react';
import type { VpnNetwork, VpnSendThrough, VpnSettings } from 'citadel-internal-service-wasm-client';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { isEnterCommit } from '@/lib/keyboard-commit';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { VPN_COPY } from '@/lib/vpn/copy';
import { networkText, parseNetwork } from '@/lib/vpn/networks';
import { SETTING_BLOCK, SETTING_GROUP_HEADING, SETTING_ROW } from '../setting-row';

interface Props {
  settings: VpnSettings;
  saving: boolean;
  onChange: (next: Partial<VpnSettings>) => void;
}

function Networks({ networks, saving, onChange }: { networks: readonly VpnNetwork[]; saving: boolean; onChange: (next: VpnNetwork[]) => void }): JSX.Element {
  const [draft, setDraft] = useState<string>('');
  const [invalid, setInvalid] = useState<boolean>(false);
  const add = (): void => {
    const parsed: VpnNetwork | null = parseNetwork(draft);
    if (parsed === null) { setInvalid(true); return; }
    setInvalid(false);
    setDraft('');
    onChange([...networks, parsed]);
  };
  return (
    <div className="space-y-[6px] pl-0 sm:pl-[24px]" data-testid="vpn-networks">
      {networks.length === 0 && <p className="text-xs text-muted-foreground">{VPN_COPY.networksEmpty}</p>}
      <ul className="space-y-[2px]">
        {networks.map((n: VpnNetwork, i: number): JSX.Element => (
          <li key={`${networkText(n)}-${i}`} className="flex min-h-[44px] items-center justify-between gap-[8px] text-sm tabular-nums md:min-h-[32px]">
            {networkText(n)}
            <Button type="button" variant="ghost" size="icon" className="h-[44px] w-[44px] md:h-[28px] md:w-[28px]" disabled={saving} aria-label={VPN_COPY.removeNetwork(networkText(n))}
              onClick={(): void => onChange(networks.filter((_: VpnNetwork, j: number): boolean => j !== i))}>
              <X className="h-[14px] w-[14px]" aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex gap-[8px]">
        <Input aria-label={VPN_COPY.networkLabel} aria-invalid={invalid} aria-describedby={invalid ? 'vpn-network-invalid' : undefined} value={draft} placeholder="10.0.0.0/8"
          className="h-[44px] md:h-[32px]" onChange={(e: React.ChangeEvent<HTMLInputElement>): void => setDraft(e.target.value)}
          onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>): void => { if (isEnterCommit(e)) add(); }} />
        <Button type="button" variant="outline" className="h-[44px] md:h-[32px]" disabled={saving || draft.trim() === ''} onClick={add}>{VPN_COPY.addNetwork}</Button>
      </div>
      {invalid && <p id="vpn-network-invalid" className="text-xs text-destructive">{VPN_COPY.networkInvalid}</p>}
    </div>
  );
}

export function VpnRoutingRows({ settings, saving, onChange }: Props): JSX.Element {
  const through: VpnSendThrough = settings.send_through;
  const only: readonly VpnNetwork[] | null = through === 'All' ? null : through.OnlyNetworks;
  return (
    <>
      <h2 className={SETTING_GROUP_HEADING}>{VPN_COPY.routing}</h2>
      <div className={SETTING_BLOCK} data-testid="vpn-send-through">
        <p className="text-sm font-medium" id="vpn-send-through-label">{VPN_COPY.sendThrough}</p>
        <RadioGroup aria-labelledby="vpn-send-through-label" value={only === null ? 'all' : 'only'} disabled={saving}
          onValueChange={(v: string): void => onChange({ send_through: v === 'all' ? 'All' : { OnlyNetworks: [] } })}>
          <Label className="flex min-h-[44px] cursor-pointer items-center gap-[10px] text-sm md:min-h-[28px]"><RadioGroupItem value="all" />{VPN_COPY.allTraffic}</Label>
          <Label className="flex min-h-[44px] cursor-pointer items-center gap-[10px] text-sm md:min-h-[28px]"><RadioGroupItem value="only" />{VPN_COPY.onlyNetworks}</Label>
        </RadioGroup>
        {only !== null && <Networks networks={only} saving={saving} onChange={(next: VpnNetwork[]): void => onChange({ send_through: { OnlyNetworks: next } })} />}
      </div>
      <div className={SETTING_ROW} data-testid="vpn-local-network">
        <div className="min-w-0 space-y-[2px]">
          <Label htmlFor="vpn-local" className="cursor-pointer font-medium">{VPN_COPY.localNetwork}</Label>
          <p className="text-xs text-muted-foreground">{VPN_COPY.localNetworkWhy}</p>
        </div>
        <Switch id="vpn-local" checked={settings.local_network} disabled={saving} onCheckedChange={(local_network: boolean): void => onChange({ local_network })} />
      </div>
    </>
  );
}
