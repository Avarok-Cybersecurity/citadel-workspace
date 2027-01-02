/**
 * Whether this computer keeps connection records of the people who use its connection, for how long
 * and in how much space (docs/plans/vpn/19-connection-records.md §19.3). Asked about before it is
 * turned on. What is shown as kept is what the agent holds; the numbers are the person's until saved.
 */
import { useState } from 'react';
import type { VpnLendRecords } from 'citadel-internal-service-wasm-client';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { CONSENT_COPY } from '@/lib/vpn/copy';
import { checkRecords, recordsDraft, type RecordsCheck, type RecordsDraft } from '@/lib/vpn/lend-records';
import { offerRefusalSentence } from '@/lib/vpn/offer-copy';
import { KEEP_COPY } from '@/lib/vpn/records-copy';

const FIELDS: readonly (keyof RecordsDraft)[] = ['days', 'mostMb'];
const WHAT: string = 'vpn-offer-records-what';

interface Props {
  records: VpnLendRecords;
  saving: boolean;
  onChange: (next: VpnLendRecords) => void;
}

export function VpnOfferRecords({ records, saving, onChange }: Props): JSX.Element {
  const [seen, setSeen] = useState<VpnLendRecords>(records);
  const [draft, setDraft] = useState<RecordsDraft>((): RecordsDraft => recordsDraft(records));
  const [turnedOff, setTurnedOff] = useState<boolean>(false);
  const [wrong, setWrong] = useState<keyof RecordsDraft | null>(null);
  const [asking, setAsking] = useState<VpnLendRecords | null>(null);
  const held: RecordsDraft = recordsDraft(records);
  const holds = (other: RecordsDraft): boolean => other.days === held.days && other.mostMb === held.mostMb;
  if (seen !== records) {
    setSeen(records);
    if (seen.on !== records.on) setTurnedOff(!records.on);
    if (!holds(recordsDraft(seen))) setDraft(held);
  }
  /** Hands `take` the numbers as typed, or says which one cannot be. */
  const withNumbers = (on: boolean, take: (next: VpnLendRecords) => void): void => {
    const checked: RecordsCheck = checkRecords(draft);
    setWrong(checked.ok ? null : checked.field);
    if (checked.ok) take({ on, ...checked.kept });
  };
  const submit = (e: React.FormEvent<HTMLFormElement>): void => { e.preventDefault(); withNumbers(records.on, onChange); };
  return (
    <div className="space-y-[12px]" data-testid="vpn-offer-records">
      <div className="flex items-start justify-between gap-[16px]">
        <div className="min-w-0 space-y-[4px]">
          <Label htmlFor="vpn-offer-records-switch" className="cursor-pointer font-medium text-foreground">{KEEP_COPY.title}</Label>
          <div id={WHAT} className="space-y-[2px] text-xs text-muted-foreground">
            <p>{records.on ? KEEP_COPY.on : KEEP_COPY.off}</p>{' '}
            <p>{KEEP_COPY.theirChoice}</p>
          </div>
        </div>
        <Switch id="vpn-offer-records-switch" checked={records.on} disabled={saving} aria-describedby={WHAT}
          onCheckedChange={(on: boolean): void => { if (on) withNumbers(on, setAsking); else onChange({ ...records, on }); }} />
      </div>
      <p role="status" className="text-sm text-foreground empty:hidden">{turnedOff && KEEP_COPY.turnedOff(records.days)}</p>
      <form noValidate onSubmit={submit} className="space-y-[8px]">
        <div className="grid grid-cols-1 gap-[12px] sm:grid-cols-2">
          {FIELDS.map((field: keyof RecordsDraft): JSX.Element => {
            const id: string = `vpn-offer-records-${field}`;
            return (
              <div key={field} className="min-w-0 space-y-[6px]">
                <Label htmlFor={id} className="text-sm">{KEEP_COPY[field].label}</Label>
                <div className="flex items-center gap-[8px]">
                  <Input id={id} type="number" inputMode="numeric" min="1" step="1" value={draft[field]} disabled={saving} className="h-[44px]"
                    aria-invalid={wrong === field} aria-describedby={wrong === field ? `${id}-unit ${id}-error` : `${id}-unit`}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>): void => { setDraft({ ...draft, [field]: e.target.value }); setWrong(null); }} />
                  <span id={`${id}-unit`} className="shrink-0 text-sm text-foreground">{KEEP_COPY[field].unit}</span>
                </div>
                {wrong === field && <p id={`${id}-error`} className="text-xs text-destructive">{offerRefusalSentence('BadRecords')}</p>}
              </div>
            );
          })}
        </div>
        <Button type="submit" variant="outline" className="min-h-[44px] md:min-h-[36px]" disabled={saving || holds(draft)}>{KEEP_COPY.save}</Button>
      </form>
      <AlertDialog open={asking !== null} onOpenChange={(open: boolean): void => { if (!open) setAsking(null); }}>
        <AlertDialogContent data-testid="vpn-offer-records-consent">
          <AlertDialogHeader>
            <AlertDialogTitle>{KEEP_COPY.askTitle}</AlertDialogTitle>
            <AlertDialogDescription>{KEEP_COPY.ask}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-[44px] md:min-h-[36px]">{CONSENT_COPY.cancel}</AlertDialogCancel>
            <AlertDialogAction className="min-h-[44px] md:min-h-[36px]" onClick={(): void => { if (asking !== null) onChange(asking); }}>{KEEP_COPY.agree}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
