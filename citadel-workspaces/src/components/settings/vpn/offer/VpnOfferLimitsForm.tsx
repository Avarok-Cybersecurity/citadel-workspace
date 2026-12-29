/** How much of the line the others may take, in all and each, so that nobody takes the whole of it. */
import { useState } from 'react';
import type { VpnOfferLimits } from 'citadel-internal-service-wasm-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { checkLimits, limitsDraft, type LimitsCheck, type LimitsDraft } from '@/lib/vpn/offer';
import { OFFER_COPY } from '@/lib/vpn/offer-copy';

const FIELDS: readonly (keyof LimitsDraft)[] = ['total', 'perPerson'];

interface Props {
  limits: VpnOfferLimits;
  saving: boolean;
  onChange: (next: VpnOfferLimits) => void;
}

export function VpnOfferLimitsForm({ limits, saving, onChange }: Props): JSX.Element {
  const [draft, setDraft] = useState<LimitsDraft>((): LimitsDraft => limitsDraft(limits));
  const [problem, setProblem] = useState<{ field: keyof LimitsDraft; message: string } | null>(null);
  const held: LimitsDraft = limitsDraft(limits);
  const unchanged: boolean = held.total === draft.total && held.perPerson === draft.perPerson;
  const submit = (e: React.FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const checked: LimitsCheck = checkLimits(draft);
    setProblem(checked.ok ? null : checked);
    if (checked.ok) onChange(checked.limits);
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-[8px]" data-testid="vpn-offer-limits">
      <p className="text-sm font-medium text-foreground">{OFFER_COPY.limits}</p>
      <div className="grid grid-cols-1 gap-[12px] sm:grid-cols-2">
        {FIELDS.map((field: keyof LimitsDraft): JSX.Element => {
          const id: string = `vpn-offer-${field}`;
          const error: string | null = problem?.field === field ? problem.message : null;
          return (
            <div key={field} className="min-w-0 space-y-[6px]">
              <Label htmlFor={id} className="text-sm">{OFFER_COPY[field]}</Label>
              <Input id={id} type="number" inputMode="decimal" min="0.001" step="any" value={draft[field]} disabled={saving} className="h-[44px]"
                aria-invalid={error !== null} aria-describedby={error === null ? undefined : `${id}-error`}
                onChange={(e: React.ChangeEvent<HTMLInputElement>): void => { setDraft({ ...draft, [field]: e.target.value }); setProblem(null); }} />
              {error !== null && <p id={`${id}-error`} className="text-xs text-destructive">{error}</p>}
            </div>
          );
        })}
      </div>
      <Button type="submit" variant="outline" className="min-h-[44px] md:min-h-[36px]" disabled={saving || unchanged}>{OFFER_COPY.saveLimits}</Button>
    </form>
  );
}
