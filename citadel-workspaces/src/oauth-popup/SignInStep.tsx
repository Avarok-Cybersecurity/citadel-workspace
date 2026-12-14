/**
 * Step one: this workspace account's own credentials, always. The window never reuses a session
 * held elsewhere; what is typed goes to the pop-up's own in-page agent, never to the app.
 *
 * A workspace that asks for a human check gets the main sign-in's own (useAdmissionGate and
 * AdmissionCheck): each attempt takes one fresh token, and an admission refusal shows the check.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AdmissionCheck } from '@/components/admission/AdmissionCheck';
import { useAdmissionGate, type AdmissionGate } from '@/components/admission/useAdmissionGate';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ADMISSION_ACTION } from '@/lib/admission/copy';
import { SIGN_IN_WITH_DEVICE } from '@/lib/device-pairing/entry-copy';
import { recovery } from '@/lib/recovery-route/recovery';
import type { ConsentCredentials } from './consent-backend';
import type { SignInFailure } from './consent-state';

/** What the person chose to sign in with; the check's token is added per attempt. */
type Typed = Omit<ConsentCredentials, 'admissionToken'>;

export interface SignInStepProps {
  readonly host: string;
  /** The workspace this window signs in to: the check's token is bound to it. */
  readonly serverAddress: string;
  readonly busy: boolean;
  readonly error: SignInFailure | null;
  readonly onSubmit: (credentials: ConsentCredentials) => void;
  /** "Sign in with another device" (DeviceSignInStep): offered first when this window holds no such account. */
  readonly onWithDevice: () => void;
}

const FORM_ID: string = 'consent-sign-in';
const FIELD: string = 'h-[46px] rounded-[11px] text-[15px]';

export function SignInStep({ host, serverAddress, busy, error, onSubmit, onWithDevice }: SignInStepProps): JSX.Element {
  const [username, setUsername] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const passwordField: React.RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const lastTried: React.MutableRefObject<Typed | null> = useRef<Typed | null>(null);
  const named: boolean = username.trim() !== '';
  const gate: AdmissionGate = useAdmissionGate(ADMISSION_ACTION.signIn, { serverAddress, reauth: false, accountNamed: named });
  const settle: React.MutableRefObject<AdmissionGate['settle']> = useRef<AdmissionGate['settle']>(gate.settle);
  settle.current = gate.settle;
  // settle's boolean says whether the error was an admission refusal; error.admission always is one
  // (typed AdmissionRefusal), so it is always true here and the check draws the refusal.
  useEffect((): void => { if (error?.admission) settle.current(error.admission); }, [error]);
  const unchecked: boolean = gate.visible && !gate.ready;

  const send = (typed: Typed): void => {
    lastTried.current = typed;
    const admissionToken: string | null | 'missing' = gate.take();
    if (admissionToken === 'missing') return;
    onSubmit({ ...typed, admissionToken });
  };
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!named || password === '') return;
    send({ username, password, passkey: false });
  };
  // Try again repeats the last attempt (a passkey one included) with a fresh token; Fix it focuses the password.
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
        <AdmissionCheck gate={gate} />
      </form>
      {error !== null && error.admission === null && (
        <RecoveryNotice className="rounded-[10px] border border-destructive/40 bg-destructive/10 px-[12px] py-[8px] text-[13px]"
          recovery={recovery('oauth.sign-in-failed', { retry, focus: focusPassword })}
          message={<span className="text-destructive-emphasis">{error.message}</span>} />
      )}
      <Button type="submit" form={FORM_ID} className="h-[46px] rounded-[11px] text-[15px] font-semibold" disabled={busy || !named || password === '' || unchecked}>
        {busy ? 'Signing in…' : 'Continue'}
      </Button>
      <Button type="button" variant="outline" className="h-[44px] rounded-[11px] text-[14px]" disabled={busy || !named || unchecked}
        onClick={() => send({ username, password: null, passkey: true })}>
        Use a passkey
      </Button>
      <Button type="button" variant={error?.offerDevice === true ? 'outline' : 'link'} className="h-[44px] rounded-[11px] text-[14px]" disabled={busy}
        onClick={onWithDevice} data-testid="consent-with-device" data-offered={error?.offerDevice === true}>
        {SIGN_IN_WITH_DEVICE}
      </Button>
      <p className="text-center text-[12px] leading-[1.5] text-muted-foreground">
        Your password is checked by your own agent. The app never sees it.
      </p>
    </div>
  );
}
