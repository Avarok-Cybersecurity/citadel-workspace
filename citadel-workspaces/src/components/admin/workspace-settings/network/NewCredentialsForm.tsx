/**
 * New credentials for a saved server: after a rotation on the TURN server, or when the stored
 * ones could not be kept. The server's other fields are sent as they are; only the credentials
 * (and a shared secret's lifetime) change. Emptied after every save attempt, like the Add form.
 */
import { useEffect, type FormEvent } from 'react';
import type { WorkspaceTurnLimits, WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { draftForNewCredentials } from '@/lib/turn-servers/draft';
import { CredentialFields } from './CredentialFields';
import { SaveRefusal, SECRET_FIELD } from './SaveRefusal';
import { useTurnDraft, type TurnDraftForm } from './use-turn-draft';
import { BUTTON, BUTTON_PRIMARY } from './network-styles';

interface NewCredentialsFormProps {
  server: WorkspaceTurnServer;
  limits: WorkspaceTurnLimits;
  reList: () => Promise<void>;
  onSave: (draft: WorkspaceTurnServerDraft) => Promise<void>;
  onCancel: () => void;
}

export function NewCredentialsForm({ server, limits, reList, onSave, onCancel }: NewCredentialsFormProps): JSX.Element {
  const f: TurnDraftForm = useTurnDraft(draftForNewCredentials(server), limits, onSave);
  const kind: WorkspaceTurnServer['credential_kind'] = f.draft.credentialKind;
  useEffect((): void => { f.form.current?.querySelector<HTMLInputElement>(kind === 'Static' ? '#turn-username' : `#${SECRET_FIELD[kind]}`)?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- focus once, on open

  return (
    <form ref={f.form} noValidate aria-label={`New credentials for ${server.label}`} data-testid="turn-new-credentials"
      onSubmit={(e: FormEvent<HTMLFormElement>): void => { void f.submit(e); }}
      className="grid basis-full gap-[12px] rounded-[10px] border border-border bg-background/50 p-[12px]">
      <CredentialFields draft={f.draft} errors={f.shown} limits={limits} change={f.change} touch={f.touch} />
      {f.problem !== null && <SaveRefusal failure={f.problem} kind={kind} form={f.form} reList={reList} />}
      <div className="flex flex-wrap items-center justify-end gap-[8px]">
        <button type="button" className={BUTTON} onClick={onCancel}>Cancel</button>
        <button type="submit" className={BUTTON_PRIMARY} disabled={f.wire === null || f.saving} data-testid="turn-new-credentials-save">
          {f.saving ? 'Saving…' : 'Save credentials'}
        </button>
      </div>
    </form>
  );
}
