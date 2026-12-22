/**
 * A live call's health under its header: the notice when a direction fails, and the dialog with
 * every number. One reading feeds both, so they never disagree.
 */
import { useCallback } from 'react';
import { useCall } from '@/lib/call/call-context';
import type { CallState } from '@/lib/call/call-state';
import type { CallHealth, CallHealthReading } from '@/lib/call/call-health';
import { healthHints, type HealthHint } from '@/lib/call/call-health-hints';
import { browserLabel, diagnosticsText } from '@/lib/call/call-diagnostics-text';
import { callIdentity } from '@/lib/call/identity/call-identity';
import { agentWords, identityLines } from '@/lib/call/identity/identity-text';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { useCallHealthReading } from './use-call-health-reading';
import { CallHealthNotice } from './CallHealthNotice';
import { CallElsewhereNotice } from './CallElsewhereNotice';
import { CallHealthDialog } from './CallHealthDialog';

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
  const hints: HealthHint[] = reading === null ? [] : healthHints(reading, nameOf);
  const fix: () => Promise<void> = useCallback(async (): Promise<void> => { await health()?.fixAudio(); }, [health]);
  const diagnostics: () => string = useCallback((): string => {
    const current: CallHealth | null = health();
    return reading === null || current === null ? 'No call health reading yet.' : diagnosticsText(reading, browserLabel(navigator.userAgent), (peers) => identityLines(callIdentity, agentWords(agentMode.get()), peers));
  }, [health, reading]);
  return (
    <>
      {live && <CallElsewhereNotice />}
      {live && <CallHealthNotice hints={hints} onFix={(): void => void fix()} onDetails={(): void => onOpenChange(true)} />}
      <CallHealthDialog open={open} onOpenChange={onOpenChange} reading={reading} hints={hints} nameOf={nameOf} onFix={fix} diagnostics={diagnostics} />
    </>
  );
}
