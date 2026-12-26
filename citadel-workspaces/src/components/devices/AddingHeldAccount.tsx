import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { AgentAccount } from '@/lib/admission/account-servers';
import { debugLog } from '@/lib/debug-config';
import { HELD_ACCOUNT_COPY as COPY } from '@/lib/device-pairing/held-account-copy';

type Asked = 'reading' | 'asking' | 'held' | 'another';

/**
 * Before "Sign in with another device" on a device that still holds accounts, signed out or not
 * (an agent keeps one whose device was removed): one of them is signed in to here, not added again.
 * Which account a code is for is known only once it is used, so the person says.
 */
export function AddingHeldAccount({ accounts, onBack, children }: {
  accounts: () => Promise<AgentAccount[]>;
  onBack: () => void;
  children: JSX.Element;
}): JSX.Element {
  const [asked, setAsked] = useState<Asked>('reading');
  const stopped: React.RefObject<HTMLParagraphElement> = useRef<HTMLParagraphElement>(null);
  const next: React.RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const answered: React.MutableRefObject<boolean> = useRef<boolean>(false);
  const [held, setHeld] = useState<AgentAccount[]>([]);
  useEffect((): (() => void) => {
    let live: boolean = true;
    accounts().then(
      (list: AgentAccount[]): void => { if (live) { setHeld(list); setAsked(list.length === 0 ? 'another' : 'asking'); } },
      (error: unknown): void => {
        debugLog('Devices', 'The accounts on this device could not be read', error);
        if (live) setAsked('asking');
      });
    return (): void => { live = false; };
  }, [accounts]);
  // The answer's button goes with the question, so the keyboard moves on to what replaced it.
  useEffect((): void => {
    if (asked === 'held') stopped.current?.focus();
    if (asked === 'another' && answered.current) next.current?.querySelector('input')?.focus();
  }, [asked]);
  if (asked === 'another') return <div ref={next}>{children}</div>;
  if (asked === 'reading') return <p role="status" className="text-sm">{COPY.reading}</p>;
  const back: JSX.Element = <Button type="button" variant="outline" className="min-h-[44px]" onClick={onBack} data-testid="held-account-back">{COPY.back}</Button>;
  if (asked === 'held') {
    return (
      <div className="space-y-3" data-testid="held-account-stopped">
        <p ref={stopped} tabIndex={-1} className="text-sm outline-none">{COPY.stopped}</p>
        {back}
      </div>
    );
  }
  return (
    <div className="space-y-3" data-testid="held-account-question">
      <h3 className="text-base font-semibold">{COPY.question}</h3>
      <p className="text-sm">{COPY.detail}</p>
      {held.length > 0 && (
        <><p className="text-sm font-medium">{COPY.listed}</p>
        <ul className="space-y-1 text-sm">
          {held.map((a: AgentAccount) => <li key={a.cid.toString()} className="break-words"><span className="font-medium">{a.username}</span> <span className="break-all text-muted-foreground">{a.server}</span></li>)}
        </ul></>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-[44px]" onClick={(): void => { answered.current = true; setAsked('another'); }} data-testid="held-account-another">{COPY.another}</Button>
        <Button type="button" variant="outline" className="min-h-[44px]" onClick={(): void => setAsked('held')} data-testid="held-account-same">{COPY.same}</Button>
      </div>
    </div>
  );
}
