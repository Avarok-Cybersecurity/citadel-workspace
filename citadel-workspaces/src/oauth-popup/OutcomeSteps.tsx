/** The pop-up's end screens: waiting for the app, done, and refused. */
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { oauthRefusalSurface } from '@/lib/recovery-route/surfaces/oauth';
import type { ConsentOutcome } from './popup-messages';
import { reasonCopy, type ReasonCopy } from './consent-copy';

export function ProvingStep(): JSX.Element {
  return (
    <div className="flex flex-col items-center gap-[12px] py-[16px] text-center" role="status">
      <span aria-hidden="true" className="h-[28px] w-[28px] rounded-full border-[3px] border-primary/30 border-t-primary motion-safe:animate-spin" />
      <p className="text-[14px]">Connecting to the app that opened this window…</p>
    </div>
  );
}

function Mark({ ok }: { readonly ok: boolean }): JSX.Element {
  return (
    <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true" className={ok ? 'text-success-emphasis' : 'text-destructive-emphasis'}>
      <circle cx="28" cy="28" r="26" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.5" />
      {ok
        ? <path d="M18 29l7 7 14-15" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        : <path d="M20 20l16 16M36 20L20 36" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />}
    </svg>
  );
}

export function DoneStep({ outcome, appName }: { readonly outcome: ConsentOutcome; readonly appName: string }): JSX.Element {
  const allowed: boolean = outcome.kind === 'authorized';
  return (
    <div className="flex flex-col items-center gap-[12px] py-[8px] text-center" role="status">
      <Mark ok={allowed} />
      <h1 className="text-[19px] font-semibold">{allowed ? `You're signed in to ${appName}` : `${appName} was not allowed`}</h1>
      <p className="text-[13px] leading-[1.5] text-muted-foreground">
        {allowed
          ? `This window closes by itself. Remove ${appName} at any time in Settings › Sign-in and devices.`
          : 'Nothing was shared with it. This window closes by itself.'}
      </p>
    </div>
  );
}

/** A refusal ends this sign-in; its way out (lib/recovery-route/surfaces/oauth.ts) closes the window. */
export function RefusedStep({ reason, close }: { readonly reason: string; readonly close: () => void }): JSX.Element {
  const copy: ReasonCopy = reasonCopy(reason);
  return (
    <div className="flex flex-col items-center gap-[12px] py-[8px] text-center">
      <Mark ok={false} />
      <h1 className="text-[19px] font-semibold">{copy.title}</h1>
      <RecoveryNotice className="items-center text-[13px] leading-[1.5]"
        recovery={recovery(oauthRefusalSurface(reason), { dismiss: close })}
        message={<span className="text-muted-foreground">{copy.body}</span>} />
    </div>
  );
}
