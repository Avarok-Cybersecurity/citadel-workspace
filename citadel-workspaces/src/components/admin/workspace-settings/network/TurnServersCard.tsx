/**
 * Your TURN servers: the workspace's own relays beside Citadel's, each with its switch, new
 * credentials, Test connection and a delete that asks first, an empty state that says what Citadel does meanwhile,
 * and the add form. Every change shows the list the server answers with: a refused toggle or
 * delete is said under its row, by refusal kind with its way out, and the row stays as it was.
 * A list that could not be read says so, with its way out, instead of drawing an untrue empty
 * state; until a list has been read there are no limits, so no form and no Add.
 */
import { useState } from 'react';
import type { WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { Plus } from 'lucide-react';
import { Repeat } from '@/components/network-path/network-path-icons';
import { useToast } from '@/hooks/use-toast';
import { toastSuccess } from '@/lib/toast-helpers';
import type { CitadelRelayView } from '@/lib/turn-servers/citadel-relays';
import { atTheLimit } from '@/lib/turn-servers/copy';
import { turnFailureOf, type TurnFailure } from '@/lib/turn-servers/refusal';
import type { TurnServersAnswer, TurnServersApi } from '@/lib/turn-servers/types';
import { TurnFailureNotice } from './TurnFailureNotice';
import { TurnServerRow, type RowOpen } from './TurnServerRow';
import { TurnServerForm } from './TurnServerForm';
import { NewCredentialsForm } from './NewCredentialsForm';
import { TurnTestResult } from './TurnTestResult';
import { useTurnTests, type TurnTestState, type TurnTests } from './use-turn-tests';
import { useTurnServers, type TurnServersState } from './use-turn-servers';
import { BUTTON_PRIMARY, CARD, CARD_HEAD, ICON_TILE, MUTED, ROW } from './network-styles';

/** A refused or unanswered change to one row, said under it until the next change. */
interface RowFailure {
  id: string;
  title: string;
  failure: TurnFailure;
  retry: () => Promise<void>;
}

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

/** What the workspace relays through while it has no servers of its own. */
function alreadyProvided(relays: readonly CitadelRelayView[]): string {
  if (relays.length === 0) return '';
  const names: string = new Intl.ListFormat('en', { type: 'conjunction' }).format(relays.map((r: CitadelRelayView): string => r.label));
  return `This workspace already uses ${names}, provided by Citadel. `;
}

export function TurnServersCard({ api, provided }: { api: TurnServersApi; provided: readonly CitadelRelayView[] }): JSX.Element {
  const state: TurnServersState = useTurnServers(api);
  const testing: TurnTests = useTurnTests(api);
  const { toast } = useToast();
  const [adding, setAdding] = useState<boolean>(false);
  const [open, setOpen] = useState<{ id: string; what: RowOpen } | null>(null);
  const [rowFailure, setRowFailure] = useState<RowFailure | null>(null);
  const answer: TurnServersAnswer | undefined = state.answer;
  const servers: WorkspaceTurnServer[] | undefined = answer?.servers;
  const full: boolean = answer !== undefined && answer.servers.length >= answer.limits.max_servers;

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
  /** Runs a row's change; a failure stays under the row, with the same change as its retry. */
  const rowChange = (id: string, title: string, run: () => Promise<void>): Promise<void> => {
    setRowFailure(null);
    return run().catch((error: unknown): void => { setRowFailure({ id, title, failure: turnFailureOf(error), retry: (): Promise<void> => rowChange(id, title, run) }); });
  };
  const toggle = (server: WorkspaceTurnServer, enabled: boolean): void => {
    void rowChange(server.id, `${server.label} was not ${enabled ? 'enabled' : 'disabled'}`, (): Promise<void> => state.setEnabled(server, enabled));
  };
  const remove = (server: WorkspaceTurnServer): void => {
    void rowChange(server.id, `${server.label} was not deleted`, async (): Promise<void> => {
      await state.remove(server.id);
      setOpen(null);
      toastSuccess(toast, `Deleted ${server.label}`);
    });
  };

  const empty: boolean = servers !== undefined && servers.length === 0;
  return (
    <section className={CARD} aria-labelledby="network-turn-servers" data-testid="network-turn-servers">
      {/* Offered once the list is known: in the header beside rows, in the empty state when there are none. */}
      <TurnServersHead action={answer === undefined || empty || adding || full ? null : <AddButton onClick={(): void => setAdding(true)} />} />
      {state.problem !== null && (
        <TurnFailureNotice className={ROW} title="TURN servers could not be loaded" failure={state.problem} reList={state.reload} again={{ retry: state.reload }} />
      )}
      {servers === undefined && state.problem === null && <p role="status" className={`${ROW} ${MUTED}`}>Reading this workspace's TURN servers…</p>}
      {empty && !adding && (
        <div className="grid justify-items-center gap-[6px] px-[16px] py-[28px] text-center" data-testid="network-turn-empty">
          <span className={`${ICON_TILE} h-[44px] w-[44px] rounded-[12px]`} aria-hidden="true"><Repeat className="h-[18px] w-[18px]" /></span>
          <b className="text-[14px] text-foreground">No TURN servers of your own</b>
          <p className="m-0 max-w-[420px] text-[13px] text-muted-foreground">{alreadyProvided(provided)}Add your own to keep relayed traffic on infrastructure you run.</p>
          <AddButton onClick={(): void => setAdding(true)} />
        </div>
      )}
      {answer?.servers.map((server: WorkspaceTurnServer): JSX.Element => {
        const test: TurnTestState | undefined = testing.tests.get(server.id);
        const again = (): Promise<void> => testing.run(server.id);
        const failed: RowFailure | null = rowFailure?.id === server.id ? rowFailure : null;
        return (
          <TurnServerRow key={server.id} server={server} busy={state.busy.has(server.id)} open={open?.id === server.id ? open.what : 'none'}
            onOpen={(what: RowOpen): void => setOpen(what === 'none' ? null : { id: server.id, what })}
            onToggle={(on: boolean): void => toggle(server, on)} onConfirmDelete={(): void => remove(server)}
            onTest={(): void => { void again(); }} testing={test?.kind === 'testing'}
            result={<>
              {test !== undefined && <TurnTestResult urls={server.urls} state={test} again={again} />}
              {failed !== null && <TurnFailureNotice className="basis-full text-[13px]" title={failed.title} failure={failed.failure} reList={state.reload} again={{ retry: failed.retry }} />}
            </>}>
            <NewCredentialsForm server={server} limits={answer.limits} reList={state.reload} onSave={saveCredentials(server)} onCancel={(): void => setOpen(null)} />
          </TurnServerRow>
        );
      })}
      {answer !== undefined && full && <p className={`${ROW} ${MUTED}`} data-testid="network-turn-full">{atTheLimit(answer.limits.max_servers)}</p>}
      {adding && answer !== undefined && !full && <TurnServerForm limits={answer.limits} reList={state.reload} onSave={save} onSaveAndTest={saveAndTest} onCancel={(): void => setAdding(false)} />}
    </section>
  );
}
