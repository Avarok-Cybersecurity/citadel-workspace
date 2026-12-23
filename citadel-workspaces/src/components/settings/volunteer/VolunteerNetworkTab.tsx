/**
 * Settings → Volunteer → Network: what volunteering may use of this connection, in all and for any
 * one peer (VolunteerLimits.network). Bandwidth is shown in Mbit/s and sent in kbit/s, as the agent
 * takes it. Each field's bounds come from the agent's maxima, a per-peer field's from its total, so
 * the browser holds back a value the agent would refuse; the agent checks again either way.
 * "Reset to defaults" sends the agent's own defaults. Drawn under `limitsKey` of the held limits,
 * so a saved or reverted change starts a fresh draft.
 */
import { useRef, useState } from 'react';
import type { VolunteerLimits, VolunteerSettings } from 'citadel-internal-service-wasm-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LIMITS_COPY } from '@/lib/volunteer/copy';
import { SETTING_BLOCK } from '../setting-row';
import type { LimitBounds } from '../use-volunteer-settings';

type FieldKey = 'totalBandwidth' | 'peerBandwidth' | 'totalTunnels' | 'peerTunnels';
type Draft = Record<FieldKey, string>;

const KBPS_PER_MBPS: number = 1_000;
const mbps = (kbps: number): string => String(kbps / KBPS_PER_MBPS);
const kbps = (mbpsText: string): number => Math.round(Number(mbpsText) * KBPS_PER_MBPS);

function draftOf(l: VolunteerLimits): Draft {
  const { bandwidth_kbps: bw, tunnels } = l.network;
  return { totalBandwidth: mbps(bw.total), peerBandwidth: mbps(bw.per_peer), totalTunnels: String(tunnels.total), peerTunnels: String(tunnels.per_peer) };
}

function limitsOf(d: Draft): VolunteerLimits {
  return { network: {
    bandwidth_kbps: { total: kbps(d.totalBandwidth), per_peer: kbps(d.peerBandwidth) },
    tunnels: { total: Number(d.totalTunnels), per_peer: Number(d.peerTunnels) },
  } };
}

/** Changes exactly when the held limits do. */
export function limitsKey(l: VolunteerLimits): string {
  const { bandwidth_kbps: bw, tunnels } = l.network;
  return `${bw.total}/${bw.per_peer}/${tunnels.total}/${tunnels.per_peer}`;
}

interface FieldSpec { key: FieldKey; min: string; step: string; max: string }

/** Each field's bounds: the agent's maxima, and no per-peer limit above the total in the draft. */
function specs(d: Draft, maxima: VolunteerLimits): FieldSpec[][] {
  const { bandwidth_kbps: bw, tunnels } = maxima.network;
  const totalKbps: number = Math.min(bw.per_peer, kbps(d.totalBandwidth) || bw.per_peer);
  const totalTunnels: number = Math.min(tunnels.per_peer, Number(d.totalTunnels) || tunnels.per_peer);
  // The smallest step of each unit: one kbit/s, one tunnel.
  const bwField = (key: FieldKey, maxKbps: number): FieldSpec => ({ key, min: mbps(1), step: 'any', max: mbps(maxKbps) });
  const tunnelField = (key: FieldKey, max: number): FieldSpec => ({ key, min: '1', step: '1', max: String(max) });
  return [
    [bwField('totalBandwidth', bw.total), bwField('peerBandwidth', totalKbps)],
    [tunnelField('totalTunnels', tunnels.total), tunnelField('peerTunnels', totalTunnels)],
  ];
}

interface Props {
  settings: VolunteerSettings;
  bounds: LimitBounds;
  canVolunteer: boolean;
  saving: boolean;
  onChange: (next: VolunteerSettings) => void;
}

export function VolunteerNetworkTab({ settings, bounds, canVolunteer, saving, onChange }: Props): JSX.Element {
  const held: VolunteerLimits = settings.mode.limits;
  const [draft, setDraft] = useState<Draft>((): Draft => draftOf(held));
  const [invalid, setInvalid] = useState<ReadonlySet<FieldKey>>(new Set<FieldKey>());
  const form: React.RefObject<HTMLFormElement> = useRef<HTMLFormElement>(null);
  const send = (limits: VolunteerLimits): void => onChange({ ...settings, mode: { ...settings.mode, limits } });
  const submit = (e: React.FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const fields: HTMLInputElement[] = [...(form.current?.querySelectorAll('input') ?? [])];
    const bad: FieldKey[] = fields.filter((f: HTMLInputElement): boolean => !f.checkValidity()).map((f: HTMLInputElement): FieldKey => f.name as FieldKey);
    setInvalid(new Set<FieldKey>(bad));
    if (bad.length === 0) send(limitsOf(draft));
    else fields.find((f: HTMLInputElement): boolean => f.name === bad[0])?.focus();
  };
  const locked: boolean = saving || !canVolunteer;
  return (
    <form ref={form} noValidate onSubmit={submit} className={SETTING_BLOCK} data-testid="volunteer-limits">
      <p className="text-xs text-muted-foreground">{LIMITS_COPY.intro}</p>
      {specs(draft, bounds.maxima).map((group: FieldSpec[], i: number): JSX.Element => (
        <div key={i} className="grid grid-cols-1 gap-[12px] sm:grid-cols-2">
          {group.map(({ key, min, step, max }: FieldSpec): JSX.Element => (
            <div key={key} className="min-w-0 space-y-[6px]">
              <Label htmlFor={`volunteer-${key}`} className="text-sm">{LIMITS_COPY[key]}</Label>
              <Input id={`volunteer-${key}`} name={key} type="number" inputMode="decimal" required min={min} max={max} step={step}
                value={draft[key]} disabled={locked} className="h-[44px]" aria-invalid={invalid.has(key)}
                aria-describedby={invalid.has(key) ? `volunteer-${key}-error` : undefined}
                onChange={(e: React.ChangeEvent<HTMLInputElement>): void => {
                  setDraft({ ...draft, [key]: e.target.value });
                  setInvalid(new Set<FieldKey>([...invalid].filter((k: FieldKey): boolean => k !== key)));
                }} />
              {invalid.has(key) && <p id={`volunteer-${key}-error`} className="text-xs text-destructive">{LIMITS_COPY.invalid(max)}</p>}
            </div>
          ))}
        </div>
      ))}
      <div className="flex flex-wrap gap-[8px]">
        <Button type="submit" className="min-h-[44px]" disabled={locked}>{LIMITS_COPY.save}</Button>
        <Button type="button" variant="outline" className="min-h-[44px]" disabled={locked} onClick={(): void => send(bounds.defaults)}>
          {LIMITS_COPY.reset}
        </Button>
      </div>
    </form>
  );
}
