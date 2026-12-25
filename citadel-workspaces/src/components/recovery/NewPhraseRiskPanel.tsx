import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Loader2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NEW_PHRASE_RISK_COPY as COPY } from '@/lib/recovery/new-phrase-copy';
import type { PhraseRisk } from '@/lib/recovery/new-phrase-risk';

type Kept = 'kept' | 'not-kept';

function Choice({ name, checked, label, onPick, testId }: { name: string; checked: boolean; label: string; onPick: () => void; testId: string }): JSX.Element {
  return (
    <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2 text-sm">
      <input type="radio" name={name} checked={checked} onChange={onPick} className="h-4 w-4 shrink-0 accent-primary" data-testid={testId} />{label}
    </label>
  );
}

/**
 * Asked before a new phrase is made. With other devices on the account the only way on is that
 * someone else may have the phrase; either way the person first says whether they have it.
 */
export function NewPhraseRiskPanel({ risk, busy, onMake, onCancel }: {
  risk: PhraseRisk;
  busy: boolean;
  onMake: () => void;
  onCancel: () => void;
}): JSX.Element {
  const [goingOn, setGoingOn] = useState<boolean>(risk === 'unsure');
  const [kept, setKept] = useState<Kept | null>(null);
  const name: string = useId();
  const heading: React.RefObject<HTMLHeadingElement> = useRef<HTMLHeadingElement>(null);
  // The button that led here may be far below: bring the answer to it into view, and say it.
  useEffect((): void => { heading.current?.focus(); }, []);
  const question: React.RefObject<HTMLLegendElement> = useRef<HTMLLegendElement>(null);
  const goOn = (): void => { flushSync((): void => setGoingOn(true)); question.current?.focus(); };
  return (
    <section className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-3" aria-labelledby={`${name}-title`} data-testid="new-phrase-risk" data-risk={risk}>
      <h4 id={`${name}-title`} ref={heading} tabIndex={-1} className="flex gap-2 text-sm font-semibold outline-none">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning-emphasis" aria-hidden="true" />{COPY.title}
      </h4>
      <p className="text-sm">{COPY.warning}</p>
      {!goingOn && (
        <>
          <p className="text-sm">{COPY.blocked}</p>
          <p className="text-sm">{COPY.neverWritten}</p>
        </>
      )}
      {goingOn && (
        <fieldset className="space-y-2">
          <legend ref={question} tabIndex={-1} className="mb-2 text-sm font-medium outline-none">{COPY.question}</legend>
          <Choice name={name} checked={kept === 'kept'} label={COPY.kept} onPick={(): void => setKept('kept')} testId="new-phrase-kept" />
          <Choice name={name} checked={kept === 'not-kept'} label={COPY.notKept} onPick={(): void => setKept('not-kept')} testId="new-phrase-not-kept" />
          <div role="status" className="text-sm">{kept === 'not-kept' && <p data-testid="new-phrase-not-kept-detail">{COPY.notKeptDetail}</p>}</div>
        </fieldset>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-[44px]" disabled={busy} onClick={onCancel} data-testid="new-phrase-cancel">{COPY.cancel}</Button>
        {goingOn ? (
          <Button type="button" className="min-h-[44px] gap-2" disabled={busy || kept === null} onClick={onMake} data-testid="new-phrase-make">
            {busy && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}{COPY.make}
          </Button>
        ) : (
          <Button type="button" variant="outline" className="h-auto min-h-[44px] whitespace-normal py-2 text-left" onClick={goOn} data-testid="new-phrase-stolen">{COPY.stolen}</Button>
        )}
      </div>
    </section>
  );
}
