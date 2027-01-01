/**
 * The card while the device's accounts are not yet known: the sign-in form's own silhouette (its
 * markup, SignInCardParts, with the words masked), nothing to tap, and in the row under the button
 * what the wait has come to (first-screen-wait.ts). Neither "Welcome back" nor the form, because
 * either could be wrong for another moment; when one comes, it fills in where this stands.
 *
 * It replaced an invisible copy of the new-device greeting, which left the middle of the screen
 * black while the agent answered.
 */
import { useSyncExternalStore } from 'react';
import { User, Lock } from 'lucide-react';
import { agentDownload, agentDownloadText } from '@/lib/mobile-onboarding/agent-download';
import { askWhyTheAgentIsUnreachable } from '@/lib/agent-attention';
import { downTitle } from '@/lib/connection-states/agent-pill';
import { installedAgentRecovery, type RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import type { AskView } from '@/lib/loopback-ask/loopback-ask';
import { Trace } from '@/components/loading/Trace';
import { useAllowAccessView } from '@/components/connection/AllowAccess';
import type { CardWait } from './first-screen-wait';
import { RECOVER_LINK } from '@/lib/recovery/recover-link';
import { SIGN_IN_COPY } from '@/lib/sign-in/copy';
import { passkeysAvailableHere } from '@/lib/passkey';
import { CardRule, CreateAccountLine, INERT, SIGN_IN_LABEL, SIGN_IN_LINK, SignInSlot, SignInTitle, Word } from './SignInCardParts';

/** The quiet line, by device: a computer reaches its installed agent; a phone starts the one in the page. */
export const CARD_WAIT_LINE = { computer: 'Connecting to Citadel Agent…', phone: 'Starting Citadel…' } as const;

/** While Chrome's permission is what the page waits for: nothing is dialled, so nothing is "connecting". */
export const CARD_ASKED_LINE: string = 'Your accounts appear here once Chrome allows access.';

/** A one-line link row of the form: 24px, as `tap-target` draws it with a pointer. */
const ROW: string = 'tap-target flex items-center self-start text-[12px] leading-[16px]';

function MaskedField({ label, icon }: { label: string; icon: JSX.Element }): JSX.Element {
  return (
    <div className="flex flex-col gap-[6px]">
      <div className={SIGN_IN_LABEL}><Word>{label}</Word></div>
      <div className="sign-in-box flex h-[44px] items-center gap-[10px] rounded-[10px] border border-border bg-input px-[12px] text-muted-foreground">{icon}</div>
    </div>
  );
}

/** The in-page agent's binary as it downloads, in real bytes (lib/mobile-onboarding/agent-download.ts). */
function AgentDownloadBytes(): JSX.Element | null {
  const text: string | null = agentDownloadText(useSyncExternalStore(agentDownload.subscribe, agentDownload.get));
  return text === null ? null : <span className="tabular-nums" data-testid="first-screen-agent-bytes">{text}</span>;
}

function WaitLine({ wait, computer, needsChrome }: { wait: CardWait; computer: boolean; needsChrome: boolean }): JSX.Element | null {
  const recovery: RecoveryState = useSyncExternalStore(installedAgentRecovery.subscribe, installedAgentRecovery.get);
  if (needsChrome) return <span className="text-center text-muted-foreground" data-testid="first-screen-wait-line">{CARD_ASKED_LINE}</span>;
  if (wait === 'still') return null;
  if (wait === 'connecting') {
    return (
      <span className="flex flex-wrap items-center justify-center gap-x-[10px] text-muted-foreground" data-testid="first-screen-wait-line">
        <Trace className="h-[14px] w-[14px]" label={null} />
        {computer ? CARD_WAIT_LINE.computer : <>{CARD_WAIT_LINE.phone}<AgentDownloadBytes /></>}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center justify-center gap-x-[10px] text-muted-foreground" data-testid="first-screen-wait-line">
      <i className="h-[8px] w-[8px] shrink-0 rounded-full bg-warning" aria-hidden="true" />
      {downTitle(recovery)}
      <button type="button" onClick={askWhyTheAgentIsUnreachable} className={SIGN_IN_LINK} data-testid="first-screen-try-again">Try again</button>
    </span>
  );
}

/**
 * The form's title, fields and button as shapes: inert, the shapes are the form's and none of them is a
 * control yet. Under them the row under the form's button (SignInSlot), holding `slot`: the card's wait
 * line here, nothing where the form's chunk is still on its way (pages/Landing.tsx). Without that row
 * the shape was 52px shorter than the form it stands in for, and on a slow load the card shrank by it
 * and grew back when the form arrived: the whole first screen jumped twice (CI run 49619633592).
 */
export function MaskedSignInForm({ shimmer, slot }: { shimmer: boolean; slot: JSX.Element | null }): JSX.Element {
  return (
    <div className="flex flex-col gap-[20px] max-md:gap-[18px]">
      <div {...INERT} aria-hidden="true" data-sign-in-mask={shimmer ? 'connecting' : 'still'} className="flex flex-col gap-[20px] max-md:gap-[18px]">
        <SignInTitle notice={undefined} />
        {/* The form's rows, in its order and spacing (Login.tsx, LoginFactorFields, LoginAdvancedOptions). */}
        <div className="flex flex-col gap-[16px]">
          <MaskedField label="Username" icon={<User className="h-[16px] w-[16px]" />} />
          <MaskedField label="Password" icon={<Lock className="h-[16px] w-[16px]" />} />
          <div className="flex">{passkeysAvailableHere() && <span className={ROW}><Word>{SIGN_IN_COPY.useKeyInstead}</Word></span>}</div>
          <span className={ROW}><Word>{RECOVER_LINK}</Word></span>
          <span className={`${ROW} w-full`}><Word>Advanced options</Word></span>
        </div>
        <div className="sign-in-box h-[44px] w-full rounded-[10px] bg-primary" />
      </div>
      <SignInSlot>{slot}</SignInSlot>
    </div>
  );
}

export function SignInSilhouette({ wait, computer }: { wait: CardWait; computer: boolean }): JSX.Element {
  const asked: AskView = useAllowAccessView(computer);
  const needsChrome: boolean = asked !== null && asked !== 'granted';
  return (
    <div role="status" aria-busy={wait !== 'unreachable' && !needsChrome} data-testid="first-screen-pending" className="flex flex-col gap-[20px] max-md:gap-[18px]">
      <span className="sr-only">Looking for the accounts on this device</span>
      <MaskedSignInForm shimmer={wait === 'connecting' && !needsChrome} slot={<WaitLine wait={wait} computer={computer} needsChrome={needsChrome} />} />
      <div {...INERT} aria-hidden="true" data-sign-in-mask="still" className="flex flex-col gap-[20px] max-md:gap-[18px]">
        <CardRule />
        <CreateAccountLine question="New to Citadel?" onCreateAccount={null} />
      </div>
    </div>
  );
}
