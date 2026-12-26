import { useEffect, useId, useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTabIdentity } from '@/hooks/use-tab-identity';
import type { TabIdentity } from '@/lib/tab-identity';
import { errorLog } from '@/lib/debug-config';
import { browserSignInDeps } from '@/lib/sign-in';
import { tenantOf } from '@/lib/sign-in/factors';
import { devicesAskedOver } from '@/lib/recovery/devices-asked';
import { closeKeepPhrase, KEEP_PHRASE_COPY as COPY, showsKeepPhrase } from '@/lib/recovery/keep-phrase-notice';

/** The line itself: a row of the page (workspace-notice.ts), never laid over one. */
export function KeepPhraseLine({ onClose }: { onClose: () => void }): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  const detail: string = useId();
  return (
    <div role="region" aria-label={COPY.label} data-testid="keep-phrase-notice" data-notice="" data-while-typing="away"
      className="flex w-full shrink-0 items-start gap-[10px] border-b border-warning/40 bg-card py-[4px] pl-[14px] pr-[6px] text-sm text-foreground">
      <KeyRound className="mt-[9px] h-[18px] w-[18px] shrink-0 text-warning-emphasis" aria-hidden="true" />
      <div className="min-w-0 flex-1 py-[7px]">
        <p>{COPY.line}{' '}
          <button type="button" className="inline-flex min-h-[24px] items-center underline underline-offset-2 coarse:min-h-[44px]" aria-expanded={open} aria-controls={detail}
            onClick={(): void => setOpen(!open)} data-testid="keep-phrase-more">{COPY.more}</button>
        </p>
        <p id={detail} hidden={!open} className="pt-1" data-testid="keep-phrase-detail">{COPY.detail}</p>
      </div>
      <Button type="button" size="icon" variant="ghost" className="h-[36px] w-[36px] shrink-0 coarse:h-[44px] coarse:w-[44px]" aria-label={COPY.close} onClick={onClose} data-testid="keep-phrase-close">
        <X className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

/** Shown for the tab's account once its agent says the account has other devices, until it is closed. */
export function KeepPhraseNotice(): JSX.Element | null {
  const me: TabIdentity | null = useTabIdentity();
  const tenant: string | null = me?.serverAddress ? tenantOf(me.serverAddress) : null;
  const cid: bigint | null = me?.cid ?? null;
  const [shown, setShown] = useState<boolean>(false);
  useEffect((): (() => void) | undefined => {
    setShown(false);
    if (tenant === null || cid === null) return undefined;
    let live: boolean = true;
    showsKeepPhrase({ tenant, cid }, devicesAskedOver(browserSignInDeps().send, cid), Date.now()).then(
      (shows: boolean): void => { if (live) setShown(shows); },
      (error: unknown): void => errorLog('Recovery', 'Could not tell whether the account has other devices', error));
    return (): void => { live = false; };
  }, [tenant, cid]);
  if (!shown || tenant === null || cid === null) return null;
  const close = (): void => {
    setShown(false);
    closeKeepPhrase({ tenant, cid }, Date.now()).catch((error: unknown): void => errorLog('Recovery', 'Could not remember that the notice was closed', error));
  };
  return <KeepPhraseLine onClose={close} />;
}
