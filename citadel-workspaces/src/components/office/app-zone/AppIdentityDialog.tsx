/**
 * Where a member types their identity's password for an app: the workspace's own dialog over the
 * whole page, which no app can draw, since an app paints only inside its own place. Opened by the
 * member from the app's place (AppIdentityPanel.tsx), never by itself. While it is open no app on
 * the page gets their input (input-hold.ts).
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ConfirmPhrase, CreateIdentityForm } from '@/components/sign-in-with-citadel/CreateIdentity';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { IDENTITY_PASSWORD_ACCOUNT, PasswordAccountField } from '@/components/ui/password-account-field';
import { pageInputHold } from '@/lib/citadel-apps/runtime/input-hold';
import { explain } from '@/lib/sign-in-with-citadel/messages';
import type { IdentityUnlock } from './use-identity-unlock';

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

function Step({ unlock: u, onClose }: { unlock: IdentityUnlock; onClose: () => void }): JSX.Element {
  if (u.step.kind === 'phrase') {
    return <ConfirmPhrase phrase={u.step.phrase} checks={u.step.checks} error={u.step.error} onConfirm={u.confirmPhrase} onCancel={null} />;
  }
  if (u.step.kind === 'none') return <Button onClick={u.startCreating} data-testid="app-identity-set-up">Set up your identity</Button>;
  if (u.step.kind === 'create') return <CreateIdentityForm busy={u.busy} error={u.step.error} onCreate={u.create} onCancel={onClose} />;
  return <UnlockForm busy={u.busy} error={u.step.kind === 'unlock' ? u.step.error : null} onUnlock={u.unlock} />;
}

export function AppIdentityDialog({ appName, unlock, onClose }: { appName: string; unlock: IdentityUnlock; onClose: () => void }): JSX.Element {
  useEffect((): (() => void) => pageInputHold.hold(), []);
  const kind: IdentityUnlock['step']['kind'] = unlock.step.kind;
  const making: boolean = kind === 'none' || kind === 'create' || kind === 'phrase';
  return (
    <Dialog open onOpenChange={(open: boolean): void => { if (!open) onClose(); }}>
      {/* The shared forms' controls, at a size a finger can press. A press beside it does not throw away what was typed. */}
      <DialogContent data-testid="app-identity-dialog" onInteractOutside={(e: Event): void => e.preventDefault()} className="max-w-[440px] [&_button]:min-h-[44px] [&_button]:min-w-[44px] [&_input:not([hidden])]:min-h-[44px]">
        <DialogHeader className="text-left">
          <DialogTitle className="break-words pr-[36px]">{making ? 'Set up your Citadel identity' : 'Unlock your Citadel identity'}</DialogTitle>
          <DialogDescription className="break-words">
            The workspace asks for this, not {appName}. Its window covers the whole page; an app can only draw in its own place.
          </DialogDescription>
        </DialogHeader>
        <Step unlock={unlock} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
