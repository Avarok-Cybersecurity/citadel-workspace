import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery, type Recovery } from '@/lib/recovery-route/recovery';
import type { JoinFailure } from './join-failure';

interface JoinFailureNoticeProps {
  readonly failure: JoinFailure;
  readonly onRetry: () => Promise<void>;
  /** Back to the step the address and the server password are on. */
  readonly onAddressStep: () => void;
}

/** Why the registration failed. It stays until the next attempt, above the buttons, where the fields never scroll it away. */
export function JoinFailureNotice({ failure, onRetry, onAddressStep }: JoinFailureNoticeProps): JSX.Element {
  const way: Recovery = failure.change === null
    ? recovery('join.registration-failed', { retry: onRetry })
    : recovery('join.refused-as-typed', { focus: failure.change === 'username' ? (): void => document.getElementById('username')?.focus() : onAddressStep });
  return (
    <div data-testid="join-failure" className="mx-6 mb-2 rounded-lg border border-destructive/20 bg-destructive/10 p-3">
      <RecoveryNotice recovery={way} title={failure.title} message={failure.description} />
    </div>
  );
}
