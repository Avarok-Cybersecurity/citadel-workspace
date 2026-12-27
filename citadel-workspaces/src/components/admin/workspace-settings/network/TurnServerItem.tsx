/** One TURN server wired to its state: the row, its last test, its refused change and the new-credentials form. */
import type { WorkspaceTurnLimits, WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { NewCredentialsForm } from './NewCredentialsForm';
import { TurnFailureNotice } from './TurnFailureNotice';
import { TurnServerRow, type RowOpen } from './TurnServerRow';
import { TurnTestResult } from './TurnTestResult';
import type { RowFailure, TurnRows } from './use-turn-rows';
import type { TurnTestState } from './use-turn-tests';

interface TurnServerItemProps {
  server: WorkspaceTurnServer;
  limits: WorkspaceTurnLimits;
  rows: TurnRows;
  /** Its controls under it, for a surface narrower than the page. */
  stacked: boolean;
  onDetails: (() => void) | null;
  open: RowOpen;
  onOpen: (open: RowOpen) => void;
}

export function TurnServerItem({ server, limits, rows, stacked, onDetails, open, onOpen }: TurnServerItemProps): JSX.Element {
  const { state, testing } = rows;
  const test: TurnTestState | undefined = testing.tests.get(server.id);
  const again = (): Promise<void> => testing.run(server.id);
  const failed: RowFailure | null = rows.failure?.id === server.id ? rows.failure : null;
  const close = (): void => onOpen('none');
  const saveCredentials = async (draft: WorkspaceTurnServerDraft): Promise<void> => {
    await rows.saveCredentials(server, draft);
    close();
  };
  return (
    <TurnServerRow server={server} stacked={stacked} onDetails={onDetails} busy={state.busy.has(server.id)} open={open} onOpen={onOpen}
      onToggle={(on: boolean): void => rows.toggle(server, on)} onConfirmDelete={(): void => rows.remove(server, close)}
      onTest={(): void => { void again(); }} testing={test?.kind === 'testing'}
      result={<>
        {test !== undefined && <TurnTestResult urls={server.urls} state={test} again={again} />}
        {failed !== null && <TurnFailureNotice className="basis-full text-[13px]" title={failed.title} failure={failed.failure} reList={state.reload} again={{ retry: failed.retry }} />}
      </>}>
      <NewCredentialsForm server={server} limits={limits} reList={state.reload} onSave={saveCredentials} onCancel={close} />
    </TurnServerRow>
  );
}
