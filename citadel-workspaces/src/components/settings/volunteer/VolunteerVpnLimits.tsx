/**
 * Settings → Volunteer → Network, under the ordinary limits (10 §10.8): the VPN class's own pair,
 * "VPN traffic: in all" and "for any one person", each Unlimited or a value chosen in Mbit/s, never
 * a blank field (lib/vpn/relay-limits.ts). Drawn under `relayLimitsKey` of the held pair, so a
 * saved or reverted change starts a fresh draft.
 */
import { useState } from 'react';
import type { VolunteerSettings } from 'citadel-internal-service-wasm-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { VOLUNTEER_VPN_COPY } from '@/lib/vpn/copy';
import { checkRelayLimits, relayLimitsDraft, relayLimitsKey, type BoundDraft, type RelayLimitsCheck, type RelayLimitsDraft } from '@/lib/vpn/relay-limits';
import { SETTING_BLOCK } from '../setting-row';

type Field = 'total' | 'perPeer';
const FIELDS: readonly Field[] = ['total', 'perPeer'];

export interface VolunteerVpnLimitsProps {
  settings: VolunteerSettings;
  canVolunteer: boolean;
  saving: boolean;
  onChange: (next: VolunteerSettings) => void;
}

function BoundField({ field, value, error, locked, onEdit }: { field: Field; value: BoundDraft; error: string | null; locked: boolean; onEdit: (next: BoundDraft) => void }): JSX.Element {
  const id: string = `volunteer-vpn-${field}`;
  return (
    <div className="min-w-0 space-y-[6px]">
      <Label htmlFor={`${id}-kind`} className="text-sm">{VOLUNTEER_VPN_COPY[field]}</Label>
      <select id={`${id}-kind`} value={value.unlimited ? 'unlimited' : 'at-most'} disabled={locked}
        onChange={(e: React.ChangeEvent<HTMLSelectElement>): void => onEdit({ ...value, unlimited: e.target.value === 'unlimited' })}
        className="h-[44px] w-full rounded-md border border-control-border bg-surface px-[10px] text-sm">
        <option value="unlimited">{VOLUNTEER_VPN_COPY.unlimited}</option>
        <option value="at-most">{VOLUNTEER_VPN_COPY.atMost}</option>
      </select>
      {!value.unlimited && (
        <Input id={id} type="number" inputMode="decimal" min="0.001" step="any" value={value.mbps} disabled={locked} className="h-[44px]"
          aria-label={`${VOLUNTEER_VPN_COPY[field]}, Mbit/s`} aria-invalid={error !== null} aria-describedby={error !== null ? `${id}-error` : undefined}
          onChange={(e: React.ChangeEvent<HTMLInputElement>): void => onEdit({ ...value, mbps: e.target.value })} />
      )}
      {error !== null && <p id={`${id}-error`} className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function VolunteerVpnLimits({ settings, canVolunteer, saving, onChange }: VolunteerVpnLimitsProps): JSX.Element {
  const [draft, setDraft] = useState<RelayLimitsDraft>((): RelayLimitsDraft => relayLimitsDraft(settings.mode.vpn_limits));
  const [problem, setProblem] = useState<{ field: Field; message: string } | null>(null);
  const locked: boolean = saving || !canVolunteer;
  const submit = (e: React.FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const checked: RelayLimitsCheck = checkRelayLimits(draft);
    if (!checked.ok) { setProblem({ field: checked.field, message: checked.message }); return; }
    setProblem(null);
    onChange({ ...settings, mode: { ...settings.mode, vpn_limits: checked.limits } });
  };
  return (
    <form noValidate onSubmit={submit} className={SETTING_BLOCK} data-testid="volunteer-vpn-limits">
      <p className="text-xs text-muted-foreground">{VOLUNTEER_VPN_COPY.limitsIntro}</p>
      <div className="grid grid-cols-1 gap-[12px] sm:grid-cols-2">
        {FIELDS.map((field: Field): JSX.Element => (
          <BoundField key={field} field={field} value={draft[field]} locked={locked} error={problem?.field === field ? problem.message : null}
            onEdit={(next: BoundDraft): void => { setDraft({ ...draft, [field]: next }); setProblem(null); }} />
        ))}
      </div>
      <Button type="submit" className="min-h-[44px]" disabled={locked}>{VOLUNTEER_VPN_COPY.save}</Button>
    </form>
  );
}

/** Drawn under the held pair's key, so a saved or reverted change starts a fresh draft. */
export function VolunteerVpnLimitsHeld(props: VolunteerVpnLimitsProps): JSX.Element {
  return <VolunteerVpnLimits key={relayLimitsKey(props.settings.mode.vpn_limits)} {...props} />;
}
