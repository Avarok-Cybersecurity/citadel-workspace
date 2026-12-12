/**
 * What the browser's own agent did last cannot be read, so nothing is sent
 * (lib/mobile-onboarding/unread-browser-store.ts). Trying again comes first. Going on with the
 * installed agent, which answered, is the person's choice, beside what it may cost them.
 */
import { useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { OFFER_AFTER_FAILURES, type UnreadBrowserStore } from '@/lib/mobile-onboarding/unread-browser-store';
import { recovery } from '@/lib/recovery-route/recovery';

const COPY: typeof AGENT_SETUP_COPY.unreadBrowserStore = AGENT_SETUP_COPY.unreadBrowserStore;

export interface UnreadBrowserStoreNoticeProps {
  store: UnreadBrowserStore;
  /** Opens the page's client again now; where that has to wait, the page does so by itself. */
  reconnect: () => Promise<void>;
}

export function UnreadBrowserStoreNotice({ store, reconnect }: UnreadBrowserStoreNoticeProps): JSX.Element | null {
  const failures: number = useSyncExternalStore(store.subscribe, store.failures);
  // Chosen at this many failures: one more, or none, is the answer to it.
  const [chosenAt, setChosenAt] = useState<number | null>(null);
  if (failures < OFFER_AFTER_FAILURES) return null;
  const connecting: boolean = chosenAt === failures;
  const goOn = (): void => {
    store.goOnWithoutIt();
    setChosenAt(failures);
    void reconnect();
  };
  return (
    <section data-testid="browser-store-unread" aria-label={COPY.heading} className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-h-[calc(100dvh-2rem)] max-w-md space-y-3 overflow-y-auto rounded-md border border-border bg-background p-4 text-sm text-foreground shadow-md">
      <RecoveryNotice recovery={recovery('session.browser-store-unread', { retry: reconnect })} title={COPY.heading} message={COPY.waiting} />
      <div className="space-y-2 border-t border-border pt-3">
        <p>{COPY.goOn}</p>
        {/* Sized in px: the root font is 14px, so rem sizes would fall short of a 44px target. */}
        <Button type="button" variant="outline" className="h-auto min-h-[44px] whitespace-normal" disabled={connecting} onClick={goOn}>{COPY.goOnButton}</Button>
        <p role="status" className="text-muted-foreground">{connecting && COPY.connecting}</p>
      </div>
    </section>
  );
}
