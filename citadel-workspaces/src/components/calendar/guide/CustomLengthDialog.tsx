/**
 * "Custom…" on the guide's "How long will it take?": a small window with an hours field and a
 * minutes field, the length they make said in words as it is typed, and why it cannot be used when
 * it cannot (guide-length.ts holds the bounds). Enter uses it, Escape leaves; focus starts in Hours
 * and stays in the window while it is open. Loaded only when opened (GuidePage.tsx).
 */
import { useId, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { checkLength, CUSTOM_LENGTH, lengthWords, type LengthCheck } from '@/lib/calendar/guide/guide-length';

export interface CustomLengthDialogProps {
  readonly open: boolean;
  /** The length the fields start from, in minutes. */
  readonly initial: number;
  readonly onClose: () => void;
  readonly onChoose: (minutes: number) => void;
}

const FIELD: string = 'h-[52px] w-full rounded-xl border-2 border-control-border bg-background px-[14px] text-center text-lg tabular-nums text-foreground shadow-sm focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive';

export default function CustomLengthDialog({ open, initial, onClose, onChoose }: CustomLengthDialogProps): JSX.Element {
  const base: string = useId();
  const hoursField: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  // The dialog has no trigger of its own: focus goes back to whatever opened it ("Custom…").
  const opener: MutableRefObject<HTMLElement | null> = useRef<HTMLElement | null>(null);
  const [hours, setHours] = useState<string>(String(Math.floor(initial / 60)));
  const [minutes, setMinutes] = useState<string>(String(initial % 60));
  const check: LengthCheck = checkLength(hours, minutes);
  const said: string = check.ok ? lengthWords(check.minutes) : check.why;
  return (
    <Dialog open={open} onOpenChange={(next: boolean): void => { if (!next) onClose(); }}>
      <DialogContent className="max-w-[360px] gap-[18px] rounded-2xl p-[20px]" data-testid="calendar-custom-length"
        onOpenAutoFocus={(e: Event): void => { e.preventDefault(); opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; hoursField.current?.focus(); hoursField.current?.select(); }}
        onCloseAutoFocus={(e: Event): void => { e.preventDefault(); if (opener.current?.isConnected === true) opener.current.focus(); }}>
        <DialogHeader>
          <DialogTitle className="text-lg">How long will it take?</DialogTitle>
          <DialogDescription>Between {lengthWords(CUSTOM_LENGTH.min).toLowerCase()} and {lengthWords(CUSTOM_LENGTH.max).toLowerCase()}.</DialogDescription>
        </DialogHeader>
        <form noValidate className="flex flex-col gap-[18px]" onSubmit={(e: React.FormEvent): void => { e.preventDefault(); if (check.ok) onChoose(check.minutes); }}>
          <div className="grid grid-cols-2 gap-[12px]">
            <label htmlFor={`${base}-h`} className="flex flex-col gap-[6px] text-sm font-medium text-muted-foreground">
              Hours
              <input id={`${base}-h`} type="number" inputMode="numeric" min={0} max={Math.floor(CUSTOM_LENGTH.max / 60)} step={1} value={hours} ref={hoursField}
                aria-invalid={!check.ok} aria-describedby={`${base}-said`} onChange={(e: React.ChangeEvent<HTMLInputElement>): void => setHours(e.target.value)}
                className={FIELD} data-testid="calendar-custom-length-hours" />
            </label>
            <label htmlFor={`${base}-m`} className="flex flex-col gap-[6px] text-sm font-medium text-muted-foreground">
              Minutes
              <input id={`${base}-m`} type="number" inputMode="numeric" min={0} max={59} step={1} value={minutes}
                aria-invalid={!check.ok} aria-describedby={`${base}-said`} onChange={(e: React.ChangeEvent<HTMLInputElement>): void => setMinutes(e.target.value)}
                className={FIELD} data-testid="calendar-custom-length-minutes" />
            </label>
          </div>
          <p id={`${base}-said`} aria-live="polite" data-testid="calendar-custom-length-said"
            className={`min-h-[20px] text-center text-sm ${check.ok ? 'text-foreground' : 'text-destructive-emphasis'}`}>{said}</p>
          <DialogFooter className="gap-[8px] sm:gap-[8px]">
            <Button type="button" variant="outline" className="h-[44px] rounded-xl" onClick={onClose}>Cancel</Button>
            <Button type="submit" className="h-[44px] rounded-xl" disabled={!check.ok} data-testid="calendar-custom-length-use">Use this length</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
