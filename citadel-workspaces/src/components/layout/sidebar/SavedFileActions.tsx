/**
 * Open, or Reveal in folder, for a file the agent saved and no Citadel App opens: the dialog's
 * primary action, above the saved path and its copy control (which stays, as the secondary one).
 */
import { ExternalLink, FolderOpen, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { SavedFileOffer } from '@/lib/received-files/saved-file-offer';
import type { SavedFileIO } from '@/lib/received-files/saved-file-io';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery, type Recovery } from '@/lib/recovery-route/recovery';
import { useSavedFileActions, type SavedFileActions as Actions, type SavedFileProblem } from './use-saved-file-actions';

interface SavedFileActionsProps {
  readonly name: string;
  readonly size: number;
  /** Memoised by the caller: a new offer asks the agent again. */
  readonly offer: SavedFileOffer;
  readonly io: SavedFileIO;
}

const ACTION: string = 'min-h-[44px] w-full sm:w-auto';

/** The way out of each kind of problem: retry what failed (the action that was pressed), or acknowledge. */
function problemRecovery(problem: SavedFileProblem, actions: Actions): Recovery {
  switch (problem.kind) {
    case 'program': return recovery('saved-file.program', { dismiss: actions.dismiss });
    case 'unavailable': return recovery('saved-file.unavailable', { dismiss: actions.dismiss });
    case 'failed': return recovery('saved-file.not-opened', { retry: actions.phase === 'reveal' ? actions.reveal : actions.open });
  }
}

export function SavedFileActions({ name, size, offer, io }: SavedFileActionsProps): JSX.Element | null {
  const actions: Actions = useSavedFileActions(name, size, offer, io);
  const { phase, busy, problem, done } = actions;
  if (phase === 'app' || phase === 'none') return null;
  return (
    <div className="space-y-2" data-testid="saved-file-actions" data-phase={phase}>
      {phase === 'checking' && <p className="text-sm text-muted-foreground">Checking the file with your agent…</p>}
      {(phase === 'open' || phase === 'handoff') && (
        <Button type="button" className={ACTION} onClick={(): void => { void actions.open(); }} disabled={busy} data-testid="saved-file-open">
          {busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ExternalLink className="h-4 w-4" aria-hidden="true" />}
          Open
        </Button>
      )}
      {phase === 'reveal' && (
        <Button type="button" className={ACTION} onClick={(): void => { void actions.reveal(); }} disabled={busy} data-testid="saved-file-reveal">
          <FolderOpen className="h-4 w-4" aria-hidden="true" />
          Reveal in folder
        </Button>
      )}
      {problem !== null && (
        <div data-testid="saved-file-problem">
          <RecoveryNotice className="text-sm" recovery={problemRecovery(problem, actions)} message={problem.sentence} />
        </div>
      )}
      <p role="status" className="text-sm text-muted-foreground">{done ?? ''}</p>
    </div>
  );
}
