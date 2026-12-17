/**
 * Your TURN servers: the workspace's own relays beside Citadel's, each with its switch, new
 * credentials, Test connection and a delete that asks first, an empty state that says what Citadel does meanwhile,
 * and the add form. Every change shows the list the server answers with: a refused toggle or
 * delete is a toast, and the row stays as it was. A list that could not be read says so, with
 * Try again, instead of drawing an untrue empty state.
 */
import { useState } from 'react';
import type { WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { Plus } from 'lucide-react';
import { Repeat } from '@/components/network-path/network-path-icons';
import { useToast } from '@/hooks/use-toast';
import { toastError, toastSuccess } from '@/lib/toast-helpers';
import { describeFailure } from '@/lib/failure-message';
import { recovery } from '@/lib/recovery-route/recovery';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { AT_THE_LIMIT } from '@/lib/turn-servers/copy';
import { MAX_WORKSPACE_TURN_SERVERS } from '@/lib/turn-servers/draft';
import type { TurnServersApi } from '@/lib/turn-servers/types';
import { TurnServerRow, type RowOpen } from './TurnServerRow';
import { TurnServerForm } from './TurnServerForm';
import { NewCredentialsForm } from './NewCredentialsForm';
import { TurnTestResult } from './TurnTestResult';
import { useTurnTests, type TurnTestState, type TurnTests } from './use-turn-tests';
import { useTurnServers, type TurnServersState } from './use-turn-servers';
import { BUTTON_PRIMARY, CARD, CARD_HEAD, ICON_TILE, MUTED, ROW } from './network-styles';

const SAVED_NOTE: string = "Credentials are stored encrypted and won't be shown again.";

function AddButton({ onClick }: { onClick: () => void }): JSX.Element {
  return (
    <button type="button" className={BUTTON_PRIMARY} onClick={onClick} data-testid="network-turn-add">
      <Plus className="h-[14px] w-[14px]" aria-hidden="true" />Add TURN server
    </button>
  );
}

export function TurnServersHead({ action }: { action: JSX.Element | null }): JSX.Element {
  return (
    <div className={CARD_HEAD}>
      <div className="min-w-0">
        <h3 id="network-turn-servers" className="text-[14px] font-semibold text-foreground">Your TURN servers</h3>
        <p className="m-0 text-[12px] text-muted-foreground">Members in this workspace use these alongside Citadel relays.</p>
      </div>
      {action}
    </div>
  );
}

export function TurnServersCard({ api }: { api: TurnServersApi }): JSX.Element {
  const state: TurnServersState = useTurnServers(api);
  const testing: TurnTests = useTurnTests(api);
  const { toast } = useToast();
  const [adding, setAdding] = useState<boolean>(false);
  const [open, setOpen] = useState<{ id: string; what: RowOpen } | null>(null);
  const servers: WorkspaceTurnServer[] | undefined = state.servers;
  const full: boolean = servers !== undefined && servers.length >= MAX_WORKSPACE_TURN_SERVERS;

  const save = async (draft: WorkspaceTurnServerDraft): Promise<void> => {
    await state.add(draft);
    setAdding(false);
    toastSuccess(toast, 'TURN server saved', SAVED_NOTE);
  };
  /** Test connection from the Add form: saved disabled (the admin enables it after), then tested by id. */
  const saveAndTest = async (draft: WorkspaceTurnServerDraft): Promise<void> => {
    const added: WorkspaceTurnServer | null = await state.add({ ...draft, enabled: false });
    setAdding(false);
    toastSuccess(toast, 'TURN server saved, disabled', 'Enable it once the test shows it works.');
    if (added !== null) void testing.run(added.id);
  };
  const saveCredentials = (server: WorkspaceTurnServer) => async (draft: WorkspaceTurnServerDraft): Promise<void> => {
    await state.replaceCredentials(server.id, draft);
    setOpen(null);
    toastSuccess(toast, `New credentials saved for ${server.label}`, SAVED_NOTE);
  };
  const failed = (title: string) => (error: unknown): void => toastError(toast, title, describeFailure(error, 'The server did not accept the change.'));
  const toggle = (server: WorkspaceTurnServer, enabled: boolean): void => {
    state.setEnabled(server, enabled).catch(failed(`${server.label} was not ${enabled ? 'enabled' : 'disabled'}`));
  };
  const remove = (server: WorkspaceTurnServer): void => {
    state.remove(server.id).then(
      (): void => { setOpen(null); toastSuccess(toast, `Deleted ${server.label}`); },
      failed(`${server.label} was not deleted`),
    );
  };

  const empty: boolean = servers !== undefined && servers.length === 0;
  return (
    <section className={CARD} aria-labelledby="network-turn-servers" data-testid="network-turn-servers">
      {/* Offered once the list is known: in the header beside rows, in the empty state when there are none. */}
      <TurnServersHead action={servers === undefined || empty || adding || full ? null : <AddButton onClick={(): void => setAdding(true)} />} />
      {state.problem !== null && (
        <RecoveryNotice className={ROW} recovery={recovery('list.load-failed', { retry: state.reload })} title="TURN servers could not be loaded" message={state.problem} />
      )}
      {servers === undefined && state.problem === null && <p role="status" className={`${ROW} ${MUTED}`}>Reading this workspace's TURN servers…</p>}
      {empty && !adding && (
        <div className="grid justify-items-center gap-[6px] px-[16px] py-[28px] text-center" data-testid="network-turn-empty">
          <span className={`${ICON_TILE} h-[44px] w-[44px] rounded-[12px]`} aria-hidden="true"><Repeat className="h-[18px] w-[18px]" /></span>
          <b className="text-[14px] text-foreground">No TURN servers yet</b>
          <p className="m-0 max-w-[420px] text-[13px] text-muted-foreground">Citadel relays handle fallback for this workspace. Add your own to keep relayed traffic on infrastructure you run.</p>
          <AddButton onClick={(): void => setAdding(true)} />
        </div>
      )}
      {servers?.map((server: WorkspaceTurnServer): JSX.Element => {
        const test: TurnTestState | undefined = testing.tests.get(server.id);
        const again = (): Promise<void> => testing.run(server.id);
        return (
          <TurnServerRow key={server.id} server={server} busy={state.busy.has(server.id)} open={open?.id === server.id ? open.what : 'none'}
            onOpen={(what: RowOpen): void => setOpen(what === 'none' ? null : { id: server.id, what })}
            onToggle={(on: boolean): void => toggle(server, on)} onConfirmDelete={(): void => remove(server)}
            onTest={(): void => { void again(); }} testing={test?.kind === 'testing'}
            result={test === undefined ? null : <TurnTestResult urls={server.urls} state={test} again={again} />}>
            <NewCredentialsForm server={server} onSave={saveCredentials(server)} onCancel={(): void => setOpen(null)} />
          </TurnServerRow>
        );
      })}
      {full && <p className={`${ROW} ${MUTED}`} data-testid="network-turn-full">{AT_THE_LIMIT}</p>}
      {adding && <TurnServerForm onSave={save} onSaveAndTest={saveAndTest} onCancel={(): void => setAdding(false)} />}
    </section>
  );
}
