/**
 * "Allow access to Citadel Agent" as the first screen's first action (owner-approved 2026-12-14):
 * a primary button that says what it does, and a line saying Chrome asks next, since it is the press
 * that has Chrome ask. Waiting, it says to choose Allow in Chrome's box; granted, "Access allowed"
 * for a moment before it folds away; refused, the one route Chrome offers, and Reload.
 *
 * On a computer only: a phone runs the in-page agent and never sees the permission (loopbackAskable).
 * The motion (a breathe in Full, a fading ring in Lite, a still ring with reduced motion) is CSS,
 * allow-access.css.
 */
import { lazy, Suspense, useEffect, useSyncExternalStore, type LazyExoticComponent } from 'react';
import { loopbackAskable } from '@/lib/connection-states/agent-pill';
import { allowAccessInCard, askView, loopbackAsk, type AskView, type LoopbackAsk } from '@/lib/loopback-ask/loopback-ask';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import { installedAgentRecovery, type RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { AllowAccessShape } from './allow-access-parts';

const AllowAccessBlock: LazyExoticComponent<(props: { view: Exclude<AskView, null> }) => JSX.Element> = lazy(() => import('./AllowAccessBlock'));

/** What the action shows on this page now (null: not on screen). `computer`: detectDeviceProfile. */
export function useAllowAccessView(computer: boolean): AskView {
  const ask: LoopbackAsk = useSyncExternalStore(loopbackAsk.subscribe, loopbackAsk.get);
  const mode: AgentMode = useSyncExternalStore(agentMode.subscribe, agentMode.get);
  const recovery: RecoveryState = useSyncExternalStore(installedAgentRecovery.subscribe, installedAgentRecovery.get);
  return askView(ask, loopbackAskable({ computer, mode, recovery }));
}

/**
 * The card's block. Kept mounted through "granted" so it can fold away; gone once folded.
 *
 * `waiting`: the card is still waiting for the device's accounts. The block is drawn once the page
 * runs its own agent, which is decided after that, so on a computer whose Chrome has still to ask
 * its shape holds the place meanwhile (and while its code loads): the card does not grow under the
 * person when it comes.
 */
export function AllowAccess({ computer, waiting }: { computer: boolean; waiting: boolean }): JSX.Element | null {
  const view: AskView = useAllowAccessView(computer);
  const ask: LoopbackAsk = useSyncExternalStore(loopbackAsk.subscribe, loopbackAsk.get);
  useEffect(() => {
    allowAccessInCard.set(true);
    return (): void => allowAccessInCard.set(false);
  }, []);
  if (view === null) return waiting && computer && ask.phase === 'idle' && ask.access === 'prompt' ? <AllowAccessShape /> : null;
  return <Suspense fallback={view === 'idle' ? <AllowAccessShape /> : null}><AllowAccessBlock view={view} /></Suspense>;
}
