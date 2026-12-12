/**
 * Step one: this workspace account's own credentials, always. The window never reuses a session
 * held elsewhere; what is typed goes to the pop-up's own in-page agent, never to the app.
 */
import { useRef, useState, type FormEvent } from 'react';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { recovery } from '@/lib/recovery-route/recovery';
import type { ConsentCredentials } from './consent-backend';

export interface SignInStepProps {
  readonly host: string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onSubmit: (credentials: ConsentCredentials) => void;
}

const FORM_ID: string = 'consent-sign-in';
const FIELD: string = 'h-[46px] rounded-[11px] text-[15px]';

export function SignInStep({ host, busy, error, onSubmit }: SignInStepProps): JSX.Element {
  const [username, setUsername] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const passwordField = useRef<HTMLInputElement>(null);
  const lastTried = useRef<ConsentCredentials | null>(null);
  const named: boolean = username.trim() !== '';

  const send = (credentials: ConsentCredentials): void => {
    lastTried.current = credentials;
    onSubmit(credentials);
  };
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!named || password === '') return;
    send({ username, password, passkey: false });
  };
  // Try again repeats the last attempt, a passkey one included; Fix it puts the cursor in the password.
  const retry = async (): Promise<void> => {
    if (lastTried.current !== null) send(lastTried.current);
  };
  const focusPassword = (): void => passwordField.current?.focus();

  return (
    // The notice sits outside the form: its controls are plain buttons, which inside it would submit.
    <div className="flex flex-col gap-[12px]" aria-busy={busy}>
      <form id={FORM_ID} className="flex flex-col gap-[12px]" onSubmit={submit} noValidate>
        <div className="text-center">
          <h1 className="text-[19px] font-semibold">Sign in with Citadel</h1>
          <p className="mt-[6px] text-[13px] leading-[1.5] text-muted-foreground">
            An app wants to use your account at <strong className="font-medium text-foreground [overflow-wrap:anywhere]">{host}</strong>
          </p>
        </div>
        <div className="flex flex-col gap-[5px]">
          <Label htmlFor="consent-username" className="text-[13px]">Username</Label>
          <Input id="consent-username" className={FIELD} autoComplete="username" autoCapitalize="none" spellCheck={false}
            value={username} onChange={(e) => setUsername(e.target.value)} disabled={busy} required />
        </div>
        <div className="flex flex-col gap-[5px]">
          <Label htmlFor="consent-password" className="text-[13px]">Password</Label>
          <Input id="consent-password" ref={passwordField} className={FIELD} type="password" autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
        </div>
      </form>
      {error !== null && (
        <RecoveryNotice className="rounded-[10px] border border-destructive/40 bg-destructive/10 px-[12px] py-[8px] text-[13px]"
          recovery={recovery('oauth.sign-in-failed', { retry, focus: focusPassword })}
          message={<span className="text-destructive-emphasis">{error}</span>} />
      )}
      <Button type="submit" form={FORM_ID} className="h-[46px] rounded-[11px] text-[15px] font-semibold" disabled={busy || !named || password === ''}>
        {busy ? 'Signing in…' : 'Continue'}
      </Button>
      <Button type="button" variant="outline" className="h-[44px] rounded-[11px] text-[14px]" disabled={busy || !named}
        onClick={() => send({ username, password: null, passkey: true })}>
        Use a passkey
      </Button>
      <p className="text-center text-[12px] leading-[1.5] text-muted-foreground">
        Your password is checked by your own agent. The app never sees it.
      </p>
    </div>
  );
}
