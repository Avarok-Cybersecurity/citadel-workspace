/**
 * Advanced, a disclosure closed until opened (10 §10.2): the path (what the relay system can do
 * today: automatic, direct only, or through the relay in use) and Performance (Balanced or
 * Maximum throughput, 17-decisions.md #12). The MTU is not a setting.
 */
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { VpnPath, VpnProfile, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';
import type { TopologyGraph } from '@/lib/network-path/model';
import { contactLabel } from '@/lib/vpn/path';
import type { LivePath } from '@/lib/vpn/live';
import { VPN_COPY } from '@/lib/vpn/copy';
import { SETTING_BLOCK } from '../setting-row';

interface Props {
  view: VpnView;
  graph: TopologyGraph | null;
  path: LivePath;
  saving: boolean;
  onChange: (next: Partial<VpnSettings>) => void;
}

const OPTION: string = 'flex min-h-[44px] cursor-pointer items-center gap-[10px] text-sm md:min-h-[28px]';

function pathValue(path: VpnPath): string {
  return typeof path === 'object' ? `relay:${path.ThroughRelay.cid}` : path;
}

function pathOf(value: string): VpnPath {
  return value.startsWith('relay:') ? { ThroughRelay: { cid: BigInt(value.slice('relay:'.length)) } } : value === 'DirectOnly' ? 'DirectOnly' : 'Automatic';
}

export function VpnAdvanced({ view, graph, path, saving, onChange }: Props): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  const { settings } = view;
  // The relay offered by name is the one in use, or the one already chosen: what the relay system can do today.
  const inUse: bigint | null = path.shown === 'path' && path.carrier.kind === 'contact' ? path.carrier.cid : null;
  const relay: bigint | null = typeof settings.path === 'object' ? settings.path.ThroughRelay.cid : inUse;
  return (
    <div className={SETTING_BLOCK} data-testid="vpn-advanced">
      <button type="button" aria-expanded={open} aria-controls="vpn-advanced-body" onClick={(): void => setOpen(!open)}
        className="flex min-h-[44px] w-full items-center justify-between text-sm font-medium text-foreground md:min-h-[28px]">
        {VPN_COPY.advanced}
        <ChevronDown className={cn('h-[16px] w-[16px] transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && (
        <div id="vpn-advanced-body" className="space-y-[12px]">
          <div className="space-y-[4px]">
            <p className="text-sm font-medium" id="vpn-path-label">{VPN_COPY.path}</p>
            <RadioGroup aria-labelledby="vpn-path-label" value={pathValue(settings.path)} disabled={saving} onValueChange={(v: string): void => onChange({ path: pathOf(v) })}>
              <Label className={OPTION}><RadioGroupItem value="Automatic" />{VPN_COPY.pathAutomatic}</Label>
              <Label className={OPTION}><RadioGroupItem value="DirectOnly" />{VPN_COPY.pathDirect}</Label>
              {relay !== null && <Label className={OPTION}><RadioGroupItem value={`relay:${relay}`} />{VPN_COPY.pathThrough(contactLabel(graph, relay))}</Label>}
            </RadioGroup>
          </div>
          <div className="space-y-[4px]">
            <p className="text-sm font-medium" id="vpn-performance-label">{VPN_COPY.performance}</p>
            <RadioGroup aria-labelledby="vpn-performance-label" value={settings.profile} disabled={saving} onValueChange={(v: string): void => onChange({ profile: v as VpnProfile })}>
              <Label className={OPTION}><RadioGroupItem value="Balanced" />{VPN_COPY.balanced}</Label>
              <Label className={OPTION}><RadioGroupItem value="MaxThroughput" />{VPN_COPY.maxThroughput}</Label>
            </RadioGroup>
            <p className="text-xs text-muted-foreground">{VPN_COPY.maxThroughputWhy}</p>
          </div>
        </div>
      )}
    </div>
  );
}
