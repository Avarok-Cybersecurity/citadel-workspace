/**
 * A window that is no longer attached to the session it shows.
 *
 * Told by the agent (`Detached`: the session was moved to another window), it says so over the
 * workspace and offers it back. That offer used to open a sign-in drawn only while the
 * workspace was loading, so in a loaded one "Open here too" did nothing and the window went on
 * looking signed in, refused everything it asked.
 *
 * Told only by a refusal (it missed the notice), it joins again with the token this browser
 * earned, and the notice is for when it has none. Not after a `Detached`: the user moved the
 * session on purpose, so it comes back when they ask.
 */
// Imported for its side effect: the listener for the 'session:activated' emitted below.
import '@/lib/session-startup-service';
import { eventEmitter } from '@/lib/event-emitter';
import { useCallback, useEffect, useRef, useState } from 'react';
import { claimSessionForThisTab, isGoneFromTheAgent, type ClaimOutcome } from '@/lib/sessions/claim-session';
import { NOT_BACK_COPY, onThisTabAttached, onThisTabDetached, onThisTabRefused, type TabAccount } from '@/lib/sessions/detached';
import { postAuthSetup } from '@/lib/post-auth-setup';
import { getSelectedUser, type TabUserContext } from '@/lib/tab-context';
import { errorLog } from '@/lib/debug-config';
import type { JoinProof } from '@/lib/sessions/attach-session';
import { lazyDialog } from '@/components/lazy-dialog';
import { movedAway } from '@/lib/sessions/moved-away';
import type { DetachedNoticeProps } from './DetachedNotice';

/** A refusal this soon after joining again is not about being attached; joining would only repeat. */
const SETTLED_MS: number = 30_000;

const LazyDetachedNotice: (props: DetachedNoticeProps) => JSX.Element | null = lazyDialog(
  (): Promise<React.ComponentType<DetachedNoticeProps>> => import('./DetachedNotice').then((m) => m.DetachedNotice),
  (): boolean => true,
);

/** What this window missed while detached: the workspace is read again, and its peers start again. */
async function catchUp(cid: bigint): Promise<void> {
  await postAuthSetup(cid);
  const tab: TabUserContext | null = await getSelectedUser();
  if (tab?.selectedCid !== cid) return;
  eventEmitter.emit('session:activated', {
    cid: cid.toString(), username: tab.selectedUsername, serverAddress: tab.selectedServerAddress, activationType: 'claim',
  });
}

/** `elsewhere`: another window has the session. `sign-in`: none has, and the account is proven first. */
type Return = 'back' | 'elsewhere' | 'sign-in';

async function comeBack(cid: bigint): Promise<Return> {
  const outcome: ClaimOutcome = await claimSessionForThisTab(cid);
  if (outcome.status === 'held-by-another-connection') return 'elsewhere';
  if (outcome.status === 'needs-sign-in') return 'sign-in';
  await catchUp(cid);
  return 'back';
}

interface Lost {
  account: TabAccount;
  /** Another window has it, as far as this one was told. */
  elsewhere: boolean;
}

/**
 * `loaded`: the workspace is up, so a refusal is news. Before that the page has not claimed its
 * session yet, refusals are expected, and the start-up claim has its own answer.
 */
export function useDetachedWindow(loaded: boolean, leave: (username: string, elsewhere: boolean) => void): JSX.Element | null {
  const [lost, setLost] = useState<Lost | null>(null);
  const returning: React.MutableRefObject<boolean> = useRef<boolean>(false);
  const returnedAt: React.MutableRefObject<number> = useRef<number>(-SETTLED_MS);

  useEffect(() => onThisTabDetached((account: TabAccount): void => setLost({ account, elsewhere: true })), []);

  const cid: bigint | null = lost?.account.cid ?? null;
  // Its polls stop while it is away (moved-away.ts), and start again when it is back or left.
  useEffect(() => { movedAway.set(cid); return (): void => { movedAway.set(null); }; }, [cid]);
  /** Runs `join`, if any, then attaches; `returning` keeps the notices it causes from doing it twice. */
  const again: (of: bigint, join?: () => Promise<void>) => Promise<Return> = useCallback(async (of: bigint, join?: () => Promise<void>): Promise<Return> => {
    returning.current = true;
    try {
      await join?.();
      const how: Return = await comeBack(of);
      if (how === 'back') returnedAt.current = performance.now();
      setLost((was: Lost | null): Lost | null => how === 'back' || was === null ? null : { ...was, elsewhere: how === 'elsewhere' });
      return how;
    } finally {
      returning.current = false;
    }
  }, []);

  // Another tab of this browser brought it back: the agent counts this window in again.
  useEffect(() => {
    if (cid === null) return undefined;
    return onThisTabAttached((): void => {
      if (returning.current) return;
      setLost(null);
      catchUp(cid).catch((e: unknown): void => errorLog('Sessions', 'attached again, but the workspace could not be read again', e));
    });
  }, [cid]);

  useEffect(() => {
    if (!loaded || cid !== null) return undefined;
    return onThisTabRefused((account: TabAccount): void => {
      if (returning.current || performance.now() - returnedAt.current < SETTLED_MS) return;
      again(account.cid)
        .then((how: Return): void => { if (how !== 'back') setLost({ account, elsewhere: how === 'elsewhere' }); })
        .catch((e: unknown): void => {
          // Signed out, not elsewhere: no window has it, and what ended it says so (SessionEndedWatcher).
          if (isGoneFromTheAgent(e)) return;
          errorLog('Sessions', 'refused, and could not join the session again', e);
          setLost({ account, elsewhere: true });
        });
    });
  }, [loaded, cid, again]);

  if (lost === null) return null;
  return (
    <LazyDetachedNotice
      username={lost.account.username}
      elsewhere={lost.elsewhere}
      reopen={async (): Promise<boolean> => (await again(lost.account.cid)) === 'back'}
      join={async (proof: JoinProof): Promise<void> => {
        const how: Return = await again(lost.account.cid, async (): Promise<void> => {
          const { browserAttach, joinWithProof } = await import('@/lib/sessions/attach-session');
          await joinWithProof(browserAttach, lost.account.cid, proof);
        });
        if (how !== 'back') throw new Error(NOT_BACK_COPY);
      }}
      leave={() => { setLost(null); leave(lost.account.username, lost.elsewhere); }}
    />
  );
}
