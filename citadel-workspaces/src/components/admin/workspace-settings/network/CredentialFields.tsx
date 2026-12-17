/**
 * The form's credentials: a static username and password, or a TURN REST shared secret and the
 * lifetime of the credentials derived from it. Write-only: never pre-filled, emptied after a save.
 */
import type { ChangeEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { CREDENTIAL_COPY } from '@/lib/turn-servers/copy';
import type { DraftErrors, TurnServerDraft } from '@/lib/turn-servers/draft';
import type { CredentialKind } from '@/lib/turn-servers/types';
import { fieldA11y, FormField } from './FormField';
import { CONTROL, FIELD, LABEL, OPTION_CARD } from './network-styles';

interface CredentialFieldsProps {
  draft: TurnServerDraft;
  errors: DraftErrors;
  change: (patch: Partial<TurnServerDraft>) => void;
  touch: (field: keyof DraftErrors) => void;
}

const KINDS: readonly CredentialKind[] = ['static', 'secret'];

export function CredentialFields({ draft, errors, change, touch }: CredentialFieldsProps): JSX.Element {
  return (
    <fieldset className={`${FIELD} border-0 p-0`}>
      <legend className={`${LABEL} mb-[5px] p-0`}>Credentials</legend>
      <div className="grid grid-cols-2 gap-[10px] max-md:grid-cols-1">
        {KINDS.map((kind: CredentialKind): JSX.Element => (
          <label key={kind} className={OPTION_CARD}>
            <input type="radio" name="turn-credential-kind" value={kind} checked={draft.credentialKind === kind}
              onChange={(): void => change({ credentialKind: kind })} className="mt-[3px] accent-primary-accent" data-testid={`turn-credential-${kind}`} />
            <span>{CREDENTIAL_COPY[kind].name}<small className="block text-[12px] text-muted-foreground">{CREDENTIAL_COPY[kind].hint}</small></span>
          </label>
        ))}
      </div>
      {draft.credentialKind === 'static' ? (
        <div className="mt-[10px] grid grid-cols-2 gap-[10px] max-md:grid-cols-1">
          <FormField id="turn-username" label="Username" error={errors.username}>
            <input {...fieldA11y('turn-username', errors.username)} className={CONTROL} autoComplete="off" value={draft.username}
              onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ username: e.target.value })} onBlur={(): void => touch('username')} />
          </FormField>
          <FormField id="turn-password" label="Password" error={errors.password}>
            <input {...fieldA11y('turn-password', errors.password)} className={CONTROL} type="password" autoComplete="new-password" value={draft.password}
              onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ password: e.target.value })} onBlur={(): void => touch('password')} />
          </FormField>
        </div>
      ) : (
        <div className="mt-[10px] grid grid-cols-2 gap-[10px] max-md:grid-cols-1">
          <FormField id="turn-secret" label="Shared secret" error={errors.sharedSecret}>
            <input {...fieldA11y('turn-secret', errors.sharedSecret)} className={CONTROL} type="password" autoComplete="new-password" value={draft.sharedSecret}
              onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ sharedSecret: e.target.value })} onBlur={(): void => touch('sharedSecret')} />
          </FormField>
          <FormField id="turn-ttl" label="Credential lifetime (seconds)" error={errors.ttlSeconds}>
            <input {...fieldA11y('turn-ttl', errors.ttlSeconds)} className={CONTROL} type="number" inputMode="numeric" min={60} max={86400} value={draft.ttlSeconds}
              onChange={(e: ChangeEvent<HTMLInputElement>): void => change({ ttlSeconds: e.target.value })} onBlur={(): void => touch('ttlSeconds')} />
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
