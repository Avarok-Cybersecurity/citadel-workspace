/**
 * A live call's health under its header: the notice when a direction fails, and the dialog with
 * every number. One reading feeds both, and both show the hints that have held (steady-hints.ts),
 * so they never disagree and never flicker.
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type LazyExoticComponent, type MutableRefObject } from 'react';
import { useCall } from '@/lib/call/call-context';
import type { CallState } from '@/lib/call/call-state';
import type { CallHealth, CallHealthReading } from '@/lib/call/call-health';
import { healthHints, type HealthHint, type MuteStates } from '@/lib/call/call-health-hints';
import { HINT_HYSTERESIS, NO_STEADY_HINTS, nextSteadyHints, type SteadyHints } from '@/lib/call/steady-hints';
import { browserLabel, diagnosticsText } from '@/lib/call/call-diagnostics-text';
import { callIdentity } from '@/lib/call/identity/call-identity';
import { agentWords, identityLines } from '@/lib/call/identity/identity-text';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { useCallHealthReading } from './use-call-health-reading';
import { CallHealthNotice } from './CallHealthNotice';
import { CallElsewhereNotice } from './CallElsewhereNotice';
import { CallHealthDialog } from './CallHealthDialog';

/** Fetched when a person asks to choose, not with every call. */
const MicrophoneChooser: LazyExoticComponent<() => JSX.Element> = lazy(() => import('./MicrophoneChooser').then((m) => ({ default: m.MicrophoneChooser })));

export interface CallHealthSectionProps {
  call: CallState;
  live: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CallHealthSection({ call, live, open, onOpenChange }: CallHealthSectionProps): JSX.Element {
  const { health } = useCall();
  const reading: CallHealthReading | null = useCallHealthReading(live);
  const nameOf: (peer: bigint) => string = useCallback((peer: bigint): string => call.participants.get(peer)?.username ?? 'the other person', [call.participants]);
  const mutes: MuteStates = useMemo((): MuteStates => ({ peerMuted: (peer: bigint): boolean => call.participants.get(peer)?.media.audio === false }), [call.participants]);
  const [steady, setSteady] = useState<SteadyHints>(NO_STEADY_HINTS);
  // Read at each reading, not a trigger for one: a rename or a mute must not count as a second.
  const wording: MutableRefObject<{ nameOf: (peer: bigint) => string; mutes: MuteStates }> = useRef({ nameOf, mutes });
  wording.current = { nameOf, mutes };
  useEffect(() => {
    if (reading === null) { setSteady(NO_STEADY_HINTS); return; }
    const found: HealthHint[] = healthHints(reading, wording.current.nameOf, wording.current.mutes);
    setSteady((previous: SteadyHints): SteadyHints => nextSteadyHints(previous, found, HINT_HYSTERESIS));
  }, [reading]);
  const fix: () => Promise<void> = useCallback(async (): Promise<void> => { await health()?.fixAudio(); }, [health]);
  const diagnostics: () => string = useCallback((): string => {
    const current: CallHealth | null = health();
    return reading === null || current === null ? 'No call health reading yet.' : diagnosticsText(reading, mutes, browserLabel(navigator.userAgent), (peers) => identityLines(callIdentity, agentWords(agentMode.get()), peers));
  }, [health, reading, mutes]);
  return (
    <>
      {live && <CallElsewhereNotice />}
      {live && <CallHealthNotice hints={steady.shown} onFix={(): void => void fix()} onDetails={(): void => onOpenChange(true)}
        renderChooser={(): JSX.Element => <Suspense fallback={null}><MicrophoneChooser /></Suspense>} />}
      <CallHealthDialog open={open} onOpenChange={onOpenChange} reading={reading} hints={steady.shown} nameOf={nameOf} onFix={fix} diagnostics={diagnostics} />
    </>
  );
}
