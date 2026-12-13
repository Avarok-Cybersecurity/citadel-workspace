/**
 * Explains the browser's local-network prompt BEFORE it appears, and says plainly what happens
 * when it was answered no.
 *
 * The page never raises the prompt on its own at start-up (loopback-probe.ts `wait-to-be-asked`):
 * a computer whose permission reads `prompt` starts the in-page agent at once, and this notice
 * offers the dial that raises the prompt, from the person's own click. A grant then reaches the
 * installed agent through the shared ledger (loopback-permission.ts): a fresh page when a dial
 * waited on the prompt, a dial now otherwise. Denied: the in-page agent keeps running, and the
 * notice says how to allow it.
 *
 * Shown only on a computer whose tab runs the in-page agent, or that waits on the person because a
 * known desktop agent did not answer (installed-agent-recovery.ts); a browser with no such
 * permission (Firefox, Safari: no prompt for WebTransport to 127.0.0.1, confirmed in Safari 27.2)
 * reads `unknown` and sees nothing here.
 */
import { useRef, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { useLoopbackAccess } from '@/hooks/use-loopback-access';
import { useCoversBottom } from '@/hooks/use-bottom-notice-inset';
import type { BottomNoticeInset } from '@/lib/bottom-notice-inset';
import type { RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import type { LoopbackAccess, LoopbackDialLedger, LoopbackGrantAction } from '@/lib/loopback-permission';
import type { AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { ValueStore } from '@/lib/value-store';
import type { LoopbackProbe } from '@/lib/mobile-onboarding/transport-choice';

const COPY: typeof AGENT_SETUP_COPY.loopbackNotice = AGENT_SETUP_COPY.loopbackNotice;
// Sized in px: the root font is 14px, so rem sizes would fall short of a 44px target.
const TARGET: string = 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export interface LoopbackPermissionNoticeProps {
  readonly permissions: Permissions | undefined;
  readonly isComputer: boolean;
  readonly mode: ValueStore<AgentMode>;
  readonly dials: LoopbackDialLedger;
  /** Dial the installed agent now, raising the prompt; hands over when it answers. */
  readonly ask: () => Promise<LoopbackProbe>;
  readonly reload: () => void;
  /** Set while a known desktop agent did not answer: the page waits on the person, not on the in-page agent. */
  readonly recovery: ValueStore<RecoveryState>;
  readonly inset: BottomNoticeInset;
}

type Asking = 'idle' | 'asking' | 'not-found';

export function LoopbackPermissionNotice(p: LoopbackPermissionNoticeProps): JSX.Element | null {
  const mode: AgentMode = useSyncExternalStore(p.mode.subscribe, p.mode.get);
  const recovery: RecoveryState = useSyncExternalStore(p.recovery.subscribe, p.recovery.get);
  const ref = useRef<HTMLDivElement | null>(null);
  const [asking, setAsking] = useState<Asking>('idle');
  const [hidden, setHidden] = useState<boolean>(false);
  const dial = (): void => {
    setAsking('asking');
    p.ask().then(
      (r: LoopbackProbe): void => setAsking(r === 'answers' ? 'idle' : 'not-found'),
      (e: unknown): void => { console.error('Dialling the installed agent failed', e); setAsking('not-found'); },
    );
  };
  const onGranted = (action: LoopbackGrantAction): void => { if (action === 'reload') p.reload(); else dial(); };
  const access: LoopbackAccess = useLoopbackAccess(p.permissions, p.dials, onGranted);
  // Only where the browser HAS the permission (Chrome): Safari and Firefox read `unknown` and show nothing.
  const shown: boolean = p.isComputer && (mode === 'worker' || recovery === 'needed') && !hidden && (access === 'prompt' || access === 'denied');
  useCoversBottom('loopback-permission', ref, shown, p.inset);
  if (!shown) return null;
  const denied: boolean = access === 'denied';
  return (
    <div ref={ref} data-testid="loopback-permission-notice" data-access={access} role="status" className="fixed bottom-4 left-4 right-4 z-50 mx-auto flex max-w-md items-start gap-2 rounded-md border border-border bg-background pl-4 text-sm text-foreground shadow-md">
      <div className="min-w-0 flex-1 py-3">
        <p className="font-medium">{denied ? COPY.deniedHeading : COPY.promptHeading}</p>
        <p className="mt-1 text-muted-foreground">{denied ? COPY.deniedBody : asking === 'not-found' ? COPY.notFound : COPY.promptBody}</p>
        {!denied && (
          <button type="button" onClick={dial} disabled={asking === 'asking'} data-testid="loopback-permission-ask" className={`${TARGET} mt-2 bg-primary px-3 text-primary-foreground hover:bg-primary/90 disabled:opacity-60`}>
            {asking === 'asking' ? COPY.connecting : COPY.promptButton}
          </button>
        )}
      </div>
      <button type="button" aria-label={COPY.dismissLabel} onClick={(): void => setHidden(true)} className={`${TARGET} text-muted-foreground hover:bg-primary-accent/15`}>
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
