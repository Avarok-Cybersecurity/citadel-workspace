/**
 * Cancelling a booking from its event (design §3.6.1 step 5), or one of the reader's own events.
 * It cannot be undone and everyone in it is told, so it is asked in two steps: "Cancel event…"
 * opens what it will do, an optional reason, and a destructive "Cancel the event" beside "Keep the
 * event", which closes it again. Who cancelled is recorded from the session, so the form never
 * asks. What happened is said in the live region beside it.
 */
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface CancelBookingProps {
  noun: 'booking' | 'event';
  /** Resolves null when cancelled, or the sentence that says what happened instead. */
  onCancel: (reason: string | null) => Promise<string | null>;
}

export function CancelBooking({ noun, onCancel }: CancelBookingProps): JSX.Element {
  const id: string = useId();
  const [asking, setAsking] = useState<boolean>(false);
  const [reason, setReason] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [said, setSaid] = useState<string>('');
  const cancel = async (): Promise<void> => {
    setBusy(true);
    const failed: string | null = await onCancel(reason.trim() === '' ? null : reason.trim());
    setBusy(false);
    setSaid(failed ?? `The ${noun} is cancelled.`);
    if (failed === null) setAsking(false);
  };
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid={`calendar-cancel-${noun}`}>
      {!asking && said === '' && (
        <Button type="button" variant="ghost" className="h-[44px] self-start rounded-xl px-3 text-destructive-emphasis hover:bg-destructive/10" aria-expanded={false} onClick={(): void => setAsking(true)}>
          Cancel {noun}…
        </Button>
      )}
      {asking && (
        <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3">
          <p className="text-sm text-foreground">Everyone in it is told, and it cannot be undone.</p>
          <label htmlFor={id} className="text-sm font-medium text-foreground">Reason (optional)</label>
          <Input id={id} className="h-[44px] min-w-0" value={reason} onChange={(e): void => setReason(e.target.value)} />
          <div className="flex min-w-0 flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" className="h-[44px] rounded-xl" disabled={busy} onClick={(): void => setAsking(false)}>Keep the {noun}</Button>
            <Button type="button" variant="destructive" className="h-[44px] rounded-xl" disabled={busy} onClick={(): void => { void cancel(); }}>{busy ? 'Cancelling…' : `Cancel the ${noun}`}</Button>
          </div>
        </div>
      )}
      <p aria-live="polite" role="status" className="text-sm text-foreground empty:hidden">{said}</p>
    </div>
  );
}
