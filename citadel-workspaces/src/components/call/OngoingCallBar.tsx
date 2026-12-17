import { lazy, Suspense, useEffect, useSyncExternalStore, type LazyExoticComponent } from 'react';
import { useCall } from '@/lib/call/call-context';
import type { CallState } from '@/lib/call/call-state';
import { shellHostsCallStrip, useCallStageVisible } from './call-stage-presence';

/** Loaded once a call is running away from its header: the app's first screen never pays for it. */
const OngoingCallStrip: LazyExoticComponent<(props: { call: CallState }) => JSX.Element> = lazy(() => import('./OngoingCallStrip').then((m) => ({ default: m.OngoingCallStrip })));

/**
 * "You are in a call" — shown when the call's own header is not on screen.
 *
 * Without this, navigating away from a call's conversation left no indication
 * anywhere that the call was still running, and no way to end it. A user could
 * walk away from a live microphone believing the call had ended with the page.
 *
 * A slim strip at the top of the content area, in flow: it pushes the page down
 * and never covers the composer or Send, as the floating pill it replaced could.
 * `shell` is the signed-in shell's copy (AppLayout, inside <main>); `page` is the
 * app-level copy for the pages outside the shell, and stands down while the shell
 * hosts one.
 */
export function OngoingCallBar({ placement }: { placement: 'shell' | 'page' }): JSX.Element | null {
  const { call } = useCall();
  const stageVisible: boolean = useCallStageVisible();
  const shellHosts: number = useSyncExternalStore(shellHostsCallStrip.subscribe, shellHostsCallStrip.get);

  useEffect(() => {
    if (placement !== 'shell') return undefined;
    shellHostsCallStrip.set(shellHostsCallStrip.get() + 1);
    return (): void => shellHostsCallStrip.set(Math.max(0, shellHostsCallStrip.get() - 1));
  }, [placement]);

  if (!call) return null;
  if (stageVisible) return null;
  if (placement === 'page' && shellHosts > 0) return null;
  // Ringing has its own card; this is for calls that are already running.
  if (call.status !== 'active' && call.status !== 'connecting') return null;
  return <Suspense fallback={null}><OngoingCallStrip call={call} /></Suspense>;
}
