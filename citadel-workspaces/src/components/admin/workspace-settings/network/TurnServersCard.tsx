/**
 * Your TURN servers: the workspace's own relays beside Citadel's, each with its switch and a delete
 * that asks first, an empty state that says what Citadel does meanwhile, and the add form. Every
 * change is the server's answer: a refused one is a toast, and the row stays as it was. A list
 * that could not be read says so, with Try again, instead of drawing an untrue empty state.
 */
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Repeat } from '@/components/network-path/network-path-icons';
import { useToast } from '@/hooks/use-toast';
import { toastError, toastSuccess } from '@/lib/toast-helpers';
import { describeFailure } from '@/lib/failure-message';
import { recovery } from '@/lib/recovery-route/recovery';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import type { TurnServerInput, TurnServersApi, TurnServerView, TurnTestResult } from '@/lib/turn-servers/types';
import { TurnServerRow } from './TurnServerRow';
import { TurnServerForm } from './TurnServerForm';
import { useTurnServers, type TurnServersState } from './use-turn-servers';
import { BUTTON_PRIMARY, CARD, CARD_HEAD, ICON_TILE, MUTED, ROW } from './network-styles';

interface TurnServersCardProps {
  api: TurnServersApi;
  nowMs: number;
}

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

export function TurnServersCard({ api, nowMs }: TurnServersCardProps): JSX.Element {
  const state: TurnServersState = useTurnServers(api);
  const { toast } = useToast();
  const [adding, setAdding] = useState<boolean>(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const servers: TurnServerView[] | undefined = state.servers;

  const save = async (input: TurnServerInput): Promise<void> => {
    await state.create(input);
    setAdding(false);
    toastSuccess(toast, 'TURN server saved', "Credentials are stored encrypted and won't be shown again.");
  };
  const testDraft = (input: TurnServerInput): Promise<TurnTestResult> => state.test({ kind: 'draft', input });
  const failed = (title: string) => (error: unknown): void => toastError(toast, title, describeFailure(error, 'The server did not accept the change.'));
  const toggle = (server: TurnServerView, enabled: boolean): void => {
    state.setEnabled(server.id, enabled).catch(failed(`${server.label} was not ${enabled ? 'enabled' : 'disabled'}`));
  };
  const remove = (server: TurnServerView): void => {
    state.remove(server.id).then(
      (): void => { setConfirming(null); toastSuccess(toast, `Deleted ${server.label}`); },
      failed(`${server.label} was not deleted`),
    );
  };

  const empty: boolean = servers !== undefined && servers.length === 0;
  return (
    <section className={CARD} aria-labelledby="network-turn-servers" data-testid="network-turn-servers">
      {/* Offered once the list is known: in the header beside rows, in the empty state when there are none. */}
      <TurnServersHead action={servers === undefined || empty || adding ? null : <AddButton onClick={(): void => setAdding(true)} />} />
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
      {servers?.map((server: TurnServerView): JSX.Element => (
        <TurnServerRow key={server.id} server={server} nowMs={nowMs} busy={state.busy.has(server.id)} confirming={confirming === server.id}
          onToggle={(on: boolean): void => toggle(server, on)} onAskDelete={(): void => setConfirming(server.id)}
          onConfirmDelete={(): void => remove(server)} onCancelDelete={(): void => setConfirming(null)} />
      ))}
      {adding && <TurnServerForm onSave={save} onTest={testDraft} onCancel={(): void => setAdding(false)} />}
    </section>
  );
}
