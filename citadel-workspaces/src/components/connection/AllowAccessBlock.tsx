/**
 * The card's "Allow access to Citadel Agent" block, drawn for the view AllowAccess decides. Loaded
 * only where Chrome has still to ask: off the path every first visit pays for (bundle budget).
 */
import { AlertTriangle, Check, Info, Plug } from 'lucide-react';
import type { AskView } from '@/lib/loopback-ask/loopback-ask';
import { ALLOW_ACCESS_COPY } from './allow-access-copy';
import { pressAllowAccess } from './press-allow-access';
import '@/styles/allow-access.css';

const reloadPage = (): void => window.location.reload();
const BUTTON: string = 'allow-access-button relative flex h-[44px] w-full items-center justify-center gap-[8px] rounded-[10px] text-[14px] font-semibold';
const HELP: string = 'm-0 flex gap-[8px] text-[13px] leading-[19px] text-muted-foreground';

function Body({ view }: { view: Exclude<AskView, null> }): JSX.Element {
  const c: typeof ALLOW_ACCESS_COPY = ALLOW_ACCESS_COPY;
  switch (view) {
    case 'idle':
      return (
        <>
          <button type="button" className={`${BUTTON} bg-primary text-primary-foreground hover:bg-primary/90`} onClick={pressAllowAccess} data-testid="allow-access-button">
            <Plug className="h-[16px] w-[16px]" aria-hidden="true" />{c.action}
          </button>
          <p className={HELP}><Info className="mt-[2px] h-[14px] w-[14px] shrink-0" aria-hidden="true" /><span>{c.next}</span></p>
        </>
      );
    case 'waiting':
      return (
        <>
          <button type="button" aria-busy="true" className={`${BUTTON} border border-primary-accent/60 text-foreground`} onClick={pressAllowAccess} data-testid="allow-access-button">
            <i className="sign-in-mark" aria-hidden="true" />{c.waiting}
          </button>
          <p className={HELP}><Info className="mt-[2px] h-[14px] w-[14px] shrink-0" aria-hidden="true" /><span>{c.waitingHelp}</span></p>
        </>
      );
    case 'granted':
      return (
        <>
          <button type="button" disabled className={`${BUTTON} bg-success text-success-foreground`} data-testid="allow-access-button">
            <Check className="h-[16px] w-[16px]" aria-hidden="true" />{c.granted}
          </button>
          <p className={HELP}><span>{c.grantedHelp}</span></p>
        </>
      );
    case 'denied':
      return (
        <>
          <p className="m-0 flex gap-[8px] text-[14px] font-semibold leading-[20px] text-warning-emphasis"><AlertTriangle className="mt-[2px] h-[16px] w-[16px] shrink-0" aria-hidden="true" /><span>{c.denied}</span></p>
          <p className={HELP}><span>{c.deniedHelp}</span></p>
          <button type="button" className={`${BUTTON} border border-border bg-secondary text-foreground`} onClick={reloadPage} data-testid="allow-access-reload">{c.reload}</button>
        </>
      );
  }
}

export default function AllowAccessBlock({ view }: { view: Exclude<AskView, null> }): JSX.Element {
  return (
    <div role="group" aria-label={ALLOW_ACCESS_COPY.action} data-testid="allow-access" data-ask={view} className="allow-access mb-[20px] flex flex-col gap-[10px] rounded-[12px] border p-[16px]">
      <div role="status" aria-live="polite" className="contents"><Body view={view} /></div>
    </div>
  );
}
