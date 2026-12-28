/**
 * "Confirm it's you" inside the dialog that needs it: why, then the account's password or its
 * security key. What was typed wrong is said at the field, and nothing around it is lost.
 */
import type { ReactNode } from 'react';
import { OpenHereTooForm } from '@/components/OpenHereTooForm';
import { SIGN_IN_COPY } from '@/lib/sign-in/copy';
import type { JoinProof } from '@/lib/sessions/attach-session';

export function ConfirmItsYou({ username, why, confirm, submitLabel, others }: {
  username: string;
  /** One sentence: what this is asked for. */
  why: string;
  confirm: (proof: JoinProof) => Promise<void>;
  submitLabel: string;
  others: (busy: boolean) => ReactNode;
}): JSX.Element {
  return (
    <div className="space-y-3" data-testid="confirm-its-you">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{SIGN_IN_COPY.stepUpTitle}</h3>
        <p className="text-sm text-muted-foreground">{why}</p>
      </div>
      <OpenHereTooForm username={username} join={confirm} submitLabel={submitLabel} others={others} />
    </div>
  );
}
