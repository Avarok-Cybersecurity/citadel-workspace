/**
 * What an account signs in with, asked so that this window may join it where it is already
 * open: its password, or its security key alone. The agent and the account's server decide
 * whether it is right, and say so in words meant for this form.
 */
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordAccountField } from '@/components/ui/password-account-field';
import { describeFailure } from '@/lib/failure-message';
import { passkeysAvailableHere } from '@/lib/passkey';
import type { JoinProof } from '@/lib/sessions/attach-session';

export interface OpenHereTooFormProps {
  username: string;
  /** Joins with `proof`; what it throws is shown here. */
  join: (proof: JoinProof) => Promise<void>;
  submitLabel: string;
  /** Why the form is being shown, when something was tried first and failed. */
  initialError?: string | null;
  /** The other ways on, before the submit; given whether a join is running. */
  others: (busy: boolean) => ReactNode;
}

export function OpenHereTooForm({ username, join, submitLabel, initialError = null, others }: OpenHereTooFormProps): JSX.Element {
  const [password, setPassword] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(initialError);
  const keysHere: boolean = passkeysAvailableHere();
  const field: React.RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const keyButton: React.RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  useEffect((): void => { field.current?.focus(); }, []);
  /** Chromium takes the focus from a control as it is disabled: each refusal gives it back, to what was tried. */
  const [refused, setRefused] = useState<{ readonly tried: 'key' | 'password' } | null>(null);
  useLayoutEffect((): void => {
    if (refused !== null) (refused.tried === 'key' ? keyButton : field).current?.focus();
  }, [refused]);

  const attempt = async (proof: JoinProof): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await join(proof);
    } catch (e: unknown) {
      setRefused({ tried: proof.password === null ? 'key' : 'password' });
      setError(describeFailure(e, 'This window could not join the session.'));
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    void attempt({ password, securityKey: keysHere });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <PasswordAccountField account={username} />
      <Input
        ref={field}
        type="password"
        autoComplete="current-password"
        aria-label="Password"
        placeholder="Password"
        data-testid="open-here-too-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        disabled={busy}
      />
      {error && <p role="alert" className="text-sm text-destructive-emphasis">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {others(busy)}
        {keysHere && (
          <Button ref={keyButton} type="button" variant="outline" className="min-h-[44px] gap-2" disabled={busy} data-testid="open-here-too-key"
            onClick={() => { void attempt({ password: null, securityKey: true }); }}>
            <KeyRound className="h-4 w-4" aria-hidden="true" />Use a security key
          </Button>
        )}
        <Button type="submit" className="min-h-[44px]" disabled={busy || password.length === 0} data-testid="open-here-too-submit">{submitLabel}</Button>
      </div>
    </form>
  );
}
