/**
 * "What a notification shows": the designer for the notifications a workspace member's wake
 * raises on this browser when the app is closed (docs/plans/wake-notifications-decisions.md,
 * stage 5). The rules stay on this browser, for this account; the server never sees them.
 */
import { useRef, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { useWakeDisplayRules, type WakeDisplayIO } from './useWakeDisplayRules';
import { WakeKindRules } from './WakeKindRules';
import { WakeSenderRules, type WakePerson } from './WakeSenderRules';
import { WakePreview } from './WakePreview';

interface SectionProps {
  io: WakeDisplayIO;
  /** The server's canonical name, as its notices name it. */
  server: string;
  /** This account's id on that server, as its notices name it. */
  account: string;
  people: readonly WakePerson[];
}

export const WEB_LIMIT_NOTE: string = 'On phones and in browsers, a notification can say who it is from and what kind it is, never what they wrote. Message text shows only on desktops running the Citadel agent, under "Message Text in Notifications".';

export function WakeDisplaySection({ io, server, account, people }: SectionProps): JSX.Element {
  const { view, save } = useWakeDisplayRules(io, server, account);
  const reset: RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  return (
    <section aria-labelledby="settings-notify-display" className="space-y-3 rounded-lg border border-border bg-card/40 p-3 sm:p-4" data-testid="settings-wake-display">
      <h4 id="settings-notify-display" className="text-sm font-semibold text-foreground">What a notification shows</h4>
      <p className="text-sm text-muted-foreground">For notifications from people in this workspace while the app is closed. Kept on this browser for this account only: set them on each browser you use.</p>
      <p className="text-xs text-muted-foreground" data-testid="wake-display-web-note">{WEB_LIMIT_NOTE}</p>
      {view.status === 'loading' && <p role="status" className="text-sm text-muted-foreground">Loading…</p>}
      {view.status === 'failed' && <RecoveryNotice recovery={recovery('push.control-unloaded', {})} message={view.message} />}
      {view.status === 'ready' && (
        <>
          {view.kept !== null && !view.core.isRules(view.kept) && (
            <RecoveryNotice
              recovery={recovery('push.display-unreadable', { focus: (): void => reset.current?.focus() })}
              message="The rules kept on this browser could not be read, so every notification says only that something new is waiting. Save new ones: change anything below, or go back to the defaults."
            />
          )}
          {view.notSaved !== null && <RecoveryNotice recovery={recovery('push.display-not-saved', { retry: (): Promise<void> => save(view.notSaved?.next ?? view.rules) })} message={view.notSaved.message} />}
          <WakeKindRules kinds={view.core.KINDS} rules={view.rules} save={save} />
          <WakeSenderRules people={people} rules={view.rules} maxSenders={view.core.MAX_SENDERS} save={save} />
          <WakePreview core={view.core} rules={view.kept} people={people} account={account} server={server} />
          <Button ref={reset} type="button" variant="outline" className="min-h-[44px] px-4" onClick={(): void => { void save(view.core.DEFAULT_RULES); }} data-testid="wake-display-reset">Back to the defaults</Button>
        </>
      )}
    </section>
  );
}
