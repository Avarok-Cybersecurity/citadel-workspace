/**
 * Says that this browser has messages of an account that the installed agent does not send
 * (lib/mobile-onboarding/unsent-apart.ts). A toast for each account, in the stack every transient
 * notice shares; hidden until the page is loaded again, and gone once nothing is left to send.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { unsentApartText, type UnsentHere } from '@/lib/mobile-onboarding/unsent-apart';
import type { ValueStore } from '@/lib/value-store';

// Sized in px: the root font is 14px, so rem sizes would fall short of a 44px target.
const TARGET: string = 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted-foreground hover:bg-primary-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function UnsentToast({ said, onHide }: { said: UnsentHere; onHide: () => void }): JSX.Element {
  return (
    <div data-testid="unsent-apart" role="status" className="flex w-full items-center gap-2 rounded-md border border-border bg-background pl-4 text-sm text-foreground shadow-lg">
      <p className="min-w-0 flex-1 break-words py-2">{unsentApartText(said)}</p>
      <button type="button" aria-label={AGENT_SETUP_COPY.notCopying.dismissLabel} onClick={onHide} className={TARGET}>
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function UnsentApartNotice({ unsent }: { unsent: ValueStore<readonly UnsentHere[]> }): null {
  const now: readonly UnsentHere[] = useSyncExternalStore(unsent.subscribe, unsent.get);
  const [hidden, setHidden] = useState<ReadonlySet<bigint>>(new Set<bigint>());
  // Each showing gets its own id: Sonner keeps a dismissed id and drops a later toast that reuses it.
  const showing: MutableRefObject<Map<bigint, string>> = useRef<Map<bigint, string>>(new Map<bigint, string>());
  const showings: MutableRefObject<number> = useRef<number>(0);
  useEffect(() => {
    const said: ReadonlyMap<bigint, UnsentHere> = new Map(
      now.filter(({ cid }: UnsentHere): boolean => !hidden.has(cid)).map((one: UnsentHere): [bigint, UnsentHere] => [one.cid, one]),
    );
    for (const [cid, id] of showing.current) {
      if (said.has(cid)) continue;
      toast.dismiss(id);
      showing.current.delete(cid);
    }
    for (const [cid, one] of said) {
      if (showing.current.has(cid)) continue;
      showings.current += 1;
      const id: string = `unsent-apart-${showings.current}`;
      showing.current.set(cid, id);
      const hide = (): void => setHidden((before: ReadonlySet<bigint>): ReadonlySet<bigint> => new Set<bigint>([...before, cid]));
      toast.custom((): JSX.Element => <UnsentToast said={one} onHide={hide} />, { id, duration: Infinity });
    }
  }, [now, hidden]);
  useEffect(() => {
    const shown: Map<bigint, string> = showing.current;
    return (): void => { for (const id of shown.values()) toast.dismiss(id); };
  }, []);
  return null;
}
