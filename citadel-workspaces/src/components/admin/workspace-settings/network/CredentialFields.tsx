/**
 * The form's credentials: a static username and password, or a TURN REST shared secret and the
 * lifetime of the credentials derived from it. Write-only: never pre-filled, emptied after a save.
 */
import type { ChangeEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { PasswordAccountField } from '@/components/ui/password-account-field';
import { CREDENTIAL_COPY } from '@/lib/turn-servers/copy';
import type { WorkspaceTurnCredentialKind, WorkspaceTurnLimits } from 'citadel-workspace-client-ts';
import type { DraftErrors, DraftField, TurnServerDraft } from '@/lib/turn-servers/draft';
import { fieldA11y, FormField } from './FormField';
import { CONTROL, FIELD, LABEL, OPTION_CARD } from './network-styles';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';

interface CredentialFieldsProps {
  draft: TurnServerDraft;
  errors: DraftErrors;
  /** The served limits; the lifetime's range is theirs. */
  limits: WorkspaceTurnLimits;
  change: (patch: Partial<TurnServerDraft>) => void;
  touch: (field: DraftField) => void;
}

const KINDS: readonly WorkspaceTurnCredentialKind[] = ['Static', 'SharedSecret'];

export function CredentialFields({ draft, errors, limits, change, touch }: CredentialFieldsProps): JSX.Element {
  return (
    <fieldset className={`${FIELD} border-0 p-0`}>
      <legend className={`${LABEL} mb-[5px] p-0`}>Credentials</legend>
      <div className="grid grid-cols-2 gap-[10px] max-md:grid-cols-1">
        {KINDS.map((kind: WorkspaceTurnCredentialKind): JSX.Element => (
          <label key={kind} className={OPTION_CARD}>
            <input type="radio" name="turn-credential-kind" value={kind} checked={draft.credentialKind === kind}
              onChange={(): void => change({ credentialKind: kind })} className="mt-[3px] accent-primary-accent" data-testid={`turn-credential-${kind}`} />
            <span>{CREDENTIAL_COPY[kind].name}<small className="block text-[12px] text-muted-foreground">{CREDENTIAL_COPY[kind].hint}</small></span>
          </label>
        ))}
      </div>
      {draft.credentialKind === 'Static' ? (
        <div className="mt-[10px] grid grid-cols-2 gap-[10px] max-md:grid-cols-1">
          <FormField id="turn-username" label="Username" error={errors.username}>
            <input {...WRITING_ASSISTANT_OPT_OUT} {...fieldA11y('turn-username', errors.username)} className={CONTROL} autoComplete="username" value={draft.username}
              onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ username: e.target.value })} onBlur={(): void => touch('username')} />
          </FormField>
          <FormField id="turn-password" label="Password" error={errors.password}>
            <input {...WRITING_ASSISTANT_OPT_OUT} {...fieldA11y('turn-password', errors.password)} className={CONTROL} type="password" autoComplete="new-password" value={draft.password}
              onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ password: e.target.value })} onBlur={(): void => touch('password')} />
          </FormField>
        </div>
      ) : (
        <div className="mt-[10px] grid grid-cols-2 gap-[10px] max-md:grid-cols-1">
          <PasswordAccountField account="Workspace TURN shared secret" />
          <FormField id="turn-secret" label="Shared secret" error={errors.sharedSecret}>
            <input {...WRITING_ASSISTANT_OPT_OUT} {...fieldA11y('turn-secret', errors.sharedSecret)} className={CONTROL} type="password" autoComplete="new-password" value={draft.sharedSecret}
              onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ sharedSecret: e.target.value })} onBlur={(): void => touch('sharedSecret')} />
          </FormField>
          <FormField id="turn-lifetime" label="Credential lifetime (seconds)" error={errors.lifetimeSecs}>
            <input {...fieldA11y('turn-lifetime', errors.lifetimeSecs)} className={CONTROL} type="number" inputMode="numeric" min={limits.min_rest_lifetime_secs} max={limits.max_rest_lifetime_secs} value={draft.lifetimeSecs}
              onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ lifetimeSecs: e.target.value })} onBlur={(): void => touch('lifetimeSecs')} />
          </FormField>
        </div>
      )}
      <p className="m-0 mt-[8px] flex items-start gap-[6px] text-[12px] text-muted-foreground">
        <KeyRound className="mt-[2px] h-[14px] w-[14px] shrink-0" aria-hidden="true" />
        Write-only. Stored encrypted; once saved they are never shown again, here or anywhere. To change them, enter new ones.
      </p>
    </fieldset>
  );
}
