/**
 * A save that failed, under the form that sent it: the words for its refusal kind, and the way
 * back. A save is never retried without the secret typed again, so trying again focuses the
 * credential field the save emptied; the limit and a deleted server read the list again, and a
 * missing permission asks the admins.
 */
import type { RefObject } from 'react';
import type { WorkspaceTurnCredentialKind } from 'citadel-workspace-client-ts';
import { CREDENTIAL_COPY } from '@/lib/turn-servers/copy';
import type { TurnFailure } from '@/lib/turn-servers/refusal';
import { TurnFailureNotice } from './TurnFailureNotice';

/** The credential field a refused save emptied. */
export const SECRET_FIELD: { readonly [K in WorkspaceTurnCredentialKind]: string } = { Static: 'turn-password', SharedSecret: 'turn-secret' };

interface SaveRefusalProps {
  failure: TurnFailure;
  kind: WorkspaceTurnCredentialKind;
  form: RefObject<HTMLFormElement>;
  reList: () => Promise<void>;
}

export function SaveRefusal({ failure, kind, form, reList }: SaveRefusalProps): JSX.Element {
  const focus = (): void => form.current?.querySelector<HTMLInputElement>(`#${SECRET_FIELD[kind]}`)?.focus();
  return (
    <TurnFailureNotice className="text-[13px]" title="This TURN server was not saved" failure={failure} reList={reList}
      again={{ focus, secretWord: CREDENTIAL_COPY[kind].secretWord }} />
  );
}
