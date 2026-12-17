/**
 * A save the server refused, drawn with its RecoveryRoute surface: the server's reason, and the
 * way back, which focuses the credential field the save emptied, since a save is never retried
 * without the secret typed again.
 */
import type { RefObject } from 'react';
import type { WorkspaceTurnCredentialKind } from 'citadel-workspace-client-ts';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { CREDENTIAL_COPY } from '@/lib/turn-servers/copy';

/** The credential field a refused save emptied. */
export const SECRET_FIELD: { readonly [K in WorkspaceTurnCredentialKind]: string } = { Static: 'turn-password', SharedSecret: 'turn-secret' };

/** The server's reason as a sentence: its reasons start lowercase and carry no full stop. */
function asSentence(text: string): string {
  const t: string = text.trim();
  const capital: string = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

interface SaveRefusalProps {
  problem: string;
  kind: WorkspaceTurnCredentialKind;
  form: RefObject<HTMLFormElement>;
}

export function SaveRefusal({ problem, kind, form }: SaveRefusalProps): JSX.Element {
  const focus = (): void => form.current?.querySelector<HTMLInputElement>(`#${SECRET_FIELD[kind]}`)?.focus();
  return (
    <RecoveryNotice className="text-[13px]" title="This TURN server was not saved" recovery={recovery('turn-server.save-refused', { focus })}
      message={`${asSentence(problem)} Type the ${CREDENTIAL_COPY[kind].secretWord} again, then save.`} />
  );
}
