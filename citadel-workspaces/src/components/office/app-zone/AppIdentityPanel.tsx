/**
 * Shown in an app's place, over the app, while its session waits for the member's Citadel identity
 * to be unlocked on their agent (identity-gate.ts). The workspace's own panel: the app neither
 * draws it nor hears of it. Unlocking connects the app by itself.
 */
import { createContext, useContext, useId, useRef, useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { ConfirmPhrase, CreateIdentityForm } from '@/components/sign-in-with-citadel/CreateIdentity';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { IDENTITY_PASSWORD_ACCOUNT, PasswordAccountField } from '@/components/ui/password-account-field';
import type { IdentityGate } from '@/lib/citadel-apps/runtime/identity-gate';
import { socketAgent } from '@/lib/sign-in-with-citadel/agent-socket';
import { explain } from '@/lib/sign-in-with-citadel/messages';
import type { IdentityPort } from '@/lib/sign-in-with-citadel/ports';
import { randomIndex } from '@/lib/sign-in-with-citadel/random-index';
import { useIdentityUnlock, type IdentityUnlock } from './use-identity-unlock';

/** The agent's identity requests: this window's own socket, unless a test or a harness stands in for the agent. */
export const IdentityAgentContext: React.Context<IdentityPort> = createContext<IdentityPort>(socketAgent());

function UnlockForm({ busy, error, onUnlock }: { busy: boolean; error: string | null; onUnlock: (password: string) => void }): JSX.Element {
  const id: string = useId();
  const field: React.RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState<string>('');
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy) return;
    if (password.length > 0) onUnlock(password);
  };
  return (
    <form onSubmit={submit} className="grid gap-[8px]" noValidate data-testid="app-identity-form">
      <PasswordAccountField account={IDENTITY_PASSWORD_ACCOUNT} />
      <Label htmlFor={`${id}-password`}>Your identity&apos;s password</Label>
      <Input ref={field} id={`${id}-password`} type="password" autoComplete="current-password" value={password} readOnly={busy}
        onChange={(e): void => setPassword(e.target.value)} aria-invalid={error === 'wrong_password' ? true : undefined}
        aria-describedby={error === null ? `${id}-hint` : `${id}-error ${id}-hint`} data-testid="app-identity-password" />
      <p id={`${id}-hint`} className="break-words text-xs text-muted-foreground">
        The one you chose when you made your identity. It goes to the Citadel agent on this computer only, never to the app.
      </p>
      {/* What went wrong and the way on, together; pressing puts the caret back where the password is typed. */}
      <div role={error === null ? undefined : 'alert'} className="grid gap-[8px]">
        {error !== null && <p id={`${id}-error`} className="break-words text-sm text-destructive-emphasis" data-testid="app-identity-error">{explain(error).body}</p>}
        <Button type="submit" aria-busy={busy} onClick={(): void => field.current?.focus()} data-testid="app-identity-unlock">{busy ? 'Connecting…' : 'Unlock and connect'}</Button>
      </div>
    </form>
  );
}

function Body({ appName, unlock: u }: { appName: string; unlock: IdentityUnlock }): JSX.Element {
  const title: string = useId();
  if (u.step.kind === 'looking') return <p role="status" className="text-sm text-muted-foreground">Asking your Citadel agent…</p>;
  if (u.step.kind === 'phrase') {
    return <ConfirmPhrase phrase={u.step.phrase} checks={u.step.checks} error={u.step.error} onConfirm={u.confirmPhrase} onCancel={null} />;
  }
  const missing: boolean = u.step.kind !== 'unlock';
  return (
    <section aria-labelledby={title} className="grid gap-[12px]">
      <div className="flex min-w-0 items-start gap-[10px]">
        <KeyRound className="mt-[2px] h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="grid min-w-0 gap-[4px]">
          <h2 id={title} className="break-words text-base font-semibold">{missing ? 'Set up your Citadel identity' : 'Unlock your Citadel identity'}</h2>
          <p className="break-words text-sm text-muted-foreground">
            {appName} connects as you with your Citadel identity{missing ? '. This computer does not have one yet.' : '. You are asked once after each sign-in here, not every time you open the app.'}
          </p>
        </div>
      </div>
      {u.step.kind === 'unlock' && <UnlockForm busy={u.busy} error={u.step.error} onUnlock={u.unlock} />}
      {u.step.kind === 'none' && <Button onClick={u.startCreating} data-testid="app-identity-set-up">Set up your identity</Button>}
      {u.step.kind === 'create' && <CreateIdentityForm busy={u.busy} error={u.step.error} onCreate={u.create} onCancel={u.stopCreating} />}
    </section>
  );
}

export default function AppIdentityPanel({ gate, appName }: { gate: IdentityGate; appName: string }): JSX.Element {
  const unlock: IdentityUnlock = useIdentityUnlock(gate, useContext(IdentityAgentContext), randomIndex);
  return (
    <div className="absolute inset-0 flex overflow-auto bg-background p-[16px]" data-testid="app-identity-panel">
      {/* The shared forms' controls, at a size a finger can press. */}
      <div className="m-auto w-full min-w-0 max-w-[420px] rounded-xl border border-border bg-surface p-[16px] text-foreground [&_button]:min-h-[44px] [&_input:not([hidden])]:min-h-[44px]">
        <Body appName={appName} unlock={unlock} />
      </div>
    </div>
  );
}
