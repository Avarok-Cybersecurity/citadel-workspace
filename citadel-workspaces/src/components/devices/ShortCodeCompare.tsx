import { Button } from '@/components/ui/button';
import { PAIRING_COPY } from '@/lib/device-pairing/pairing-copy';

/** The six digits both screens show, and the person's answer: only "Match" goes on. */
export function ShortCodeCompare({ shortCode, detail, onAnswer, busy }: {
  shortCode: string; detail: string | null; onAnswer: (codesMatch: boolean) => void; busy: boolean;
}): JSX.Element {
  return (
    <div className="space-y-4" data-testid="pairing-compare">
      <p className="text-sm font-medium" id="pairing-compare-question">{PAIRING_COPY.compareQuestion}</p>
      <p className="text-center font-mono text-3xl tracking-[0.3em] tabular-nums" data-testid="pairing-short-code"
        aria-label={shortCode.split('').join(' ')}>
        {`${shortCode.slice(0, 3)} ${shortCode.slice(3)}`}
      </p>
      {detail !== null && <p className="text-sm text-muted-foreground">{detail}</p>}
      <p className="text-xs text-muted-foreground">{PAIRING_COPY.compareNote}</p>
      <div className="flex flex-wrap gap-3" role="group" aria-labelledby="pairing-compare-question">
        <Button type="button" className="min-h-[44px] min-w-[44px] flex-1" disabled={busy} onClick={() => onAnswer(true)} data-testid="pairing-codes-match">
          {PAIRING_COPY.match}
        </Button>
        <Button type="button" variant="outline" className="min-h-[44px] min-w-[44px] flex-1" disabled={busy} onClick={() => onAnswer(false)} data-testid="pairing-codes-differ">
          {PAIRING_COPY.noMatch}
        </Button>
      </div>
    </div>
  );
}
