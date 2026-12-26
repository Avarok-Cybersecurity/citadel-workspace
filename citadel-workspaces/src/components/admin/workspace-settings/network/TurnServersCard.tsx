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
import type { TurnServersAnswer } from '@/lib/turn-servers/types';
import { TurnFailureNotice } from './TurnFailureNotice';
import { TurnServerItem } from './TurnServerItem';
import type { RowOpen } from './TurnServerRow';
import { TurnServerForm } from './TurnServerForm';
import { SAVED_NOTE, type TurnRows } from './use-turn-rows';
import { BUTTON_PRIMARY, CARD, CARD_HEAD, ICON_TILE, MUTED, ROW } from './network-styles';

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

interface TurnServersCardProps {
  rows: TurnRows;
  provided: readonly CitadelRelayView[];
  /** What opens a server's details; null for one that is not on the map. */
  openerOf: (server: WorkspaceTurnServer) => (() => void) | null;
}

export function TurnServersCard({ rows, provided, openerOf }: TurnServersCardProps): JSX.Element {
  const { state, testing } = rows;
  const { toast } = useToast();
  const [adding, setAdding] = useState<boolean>(false);
  const [open, setOpen] = useState<{ id: string; what: RowOpen } | null>(null);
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
      {answer?.servers.map((server: WorkspaceTurnServer): JSX.Element => (
        <TurnServerItem key={server.id} server={server} limits={answer.limits} rows={rows} stacked={false} onDetails={openerOf(server)} open={open?.id === server.id ? open.what : 'none'}
          onOpen={(what: RowOpen): void => setOpen(what === 'none' ? null : { id: server.id, what })} />
      ))}
      {answer !== undefined && full && <p className={`${ROW} ${MUTED}`} data-testid="network-turn-full">{atTheLimit(answer.limits.max_servers)}</p>}
      {adding && answer !== undefined && !full && <TurnServerForm limits={answer.limits} reList={state.reload} onSave={save} onSaveAndTest={saveAndTest} onCancel={(): void => setAdding(false)} />}
    </section>
  );
}
