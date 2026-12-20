import React, { useCallback } from 'react';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import type { AgentPlatform } from '@/lib/agent-download';
import { resolveConnectionState, type ConnectionStateEntry, type ProblemSignals } from '@/lib/connection-states/connection-states';
import { startUpdate } from '@/lib/update/start-update';
import { ConnectionStateDialog } from './ConnectionStateDialog';
import type { PrimaryActionHandlers } from './ConnectionPrimaryAction';
import { useProblemSignals } from './use-problem-signals';
import { requestBugReport } from '@/lib/bug-report/request';
import { chooseTheBrowser } from '@/lib/mobile-onboarding/installed-agent-recovery';

/** The surface a report from this dialog names (the reporter's `surface`, lib/bug-report/request.ts). */
export const CONNECTION_REPORT_SURFACE: string = 'agent-connection';

export interface ConnectionProblemProps {
  onClose: () => void;
  navigatorRef: Navigator;
  failure: ProblemSignals['failure'];
  /** An attempt is in flight. */
  busy: boolean;
  /** Try again: the retry dialog's own manual retry. */
  retry: () => void;
}

/**
 * Which problem the open connection dialog is about (connection-states.ts), and the dialog for it.
 * Its own chunk: what the page knows about the agent, and every state's words and actions, load
 * when the dialog first opens.
 */
export const ConnectionProblem: React.FC<ConnectionProblemProps> = ({ onClose, navigatorRef, failure, busy, retry }) => {
  const reload: () => void = useCallback((): void => window.location.reload(), []);
  const { signals, candidates }: { signals: ProblemSignals; candidates: AgentPlatform[] } = useProblemSignals({
    navigatorRef,
    failure,
    onLoopbackGranted: reload,
  });
  const entry: ConnectionStateEntry = resolveConnectionState(signals);

  const { copy }: { copy: (text: string) => Promise<boolean> } = useCopyToClipboard();
  const handlers: PrimaryActionHandlers = {
    retry,
    reload,
    // Put away, as a dismissal: the pill says "Updating Citadel Agent…" for the update's grace, and
    // an agent that does not come back leaves the "Can't reach" pill, which reopens this.
    // The update's one press (lib/update/start-update.ts): a newer page build waiting here goes with it.
    update: (required: string, installed: string): void => { startUpdate({ version: required, from: installed }); onClose(); },
    copyLink: (): Promise<boolean> => copy(window.location.href),
    // The next transport choice then starts the in-page agent (installed-agent-recovery.ts).
    useBrowser: (): void => { chooseTheBrowser(); retry(); },
  };

  return (
    <ConnectionStateDialog
      open onClose={onClose} entry={entry} signals={signals} candidates={candidates} busy={busy} handlers={handlers}
      onReport={(opener: HTMLElement): void => requestBugReport(CONNECTION_REPORT_SURFACE, opener)}
    />
  );
};
