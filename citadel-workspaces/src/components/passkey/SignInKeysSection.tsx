import { Trace } from '@/components/loading/Trace';
import { lazy, Suspense, useState, type LazyExoticComponent } from 'react';
import type { RecoveryPhrasePanel as RecoveryPhrasePanelComponent } from '@/components/recovery/RecoveryPhrasePanel';
import { KeyRound, RefreshCw, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { PASSKEY_COPY, removeCopy } from '@/lib/passkey/copy';
import { SIGN_IN_COPY } from '@/lib/sign-in/copy';
import type { SignInCredential, SignInPolicy } from '@/lib/sign-in/types';
import { defaultPasskeyLabel } from '@/components/sign-in/default-key-label';
import { PolicyChoice } from '@/components/sign-in/PolicyChoice';
import { PHRASE_COPY } from '@/lib/recovery/copy';
import { NewPhraseRiskPanel } from '@/components/recovery/NewPhraseRiskPanel';
import { usePhraseOpener, type PhraseOpener } from '@/components/recovery/use-phrase-opener';
import { StepUpDialog } from '@/components/sign-in/StepUpDialog';
import { useStepUpPrompt, type StepUpPrompt } from '@/components/sign-in/useStepUpPrompt';
import { CredentialRow } from './CredentialRow';
import { useSignInKeys, type SignInKeys } from './useSignInKeys';

const POLICIES: readonly SignInPolicy[] = ['Password', 'PasswordAndKey', 'KeyOnly'];
const RecoveryPhrasePanel: LazyExoticComponent<typeof RecoveryPhrasePanelComponent> = lazy(() => import('@/components/recovery/RecoveryPhrasePanel').then((m) => ({ default: m.RecoveryPhrasePanel })));

/** Settings -> Security -> Sign-in keys: the account's factors, as the server holds them. */
export function SignInKeysSection(): JSX.Element | null {
  const stepUp: StepUpPrompt = useStepUpPrompt();
  const k: SignInKeys = useSignInKeys(stepUp.request);
  const opener: PhraseOpener = usePhraseOpener(k.phraseRisk !== null);
  const [label, setLabel] = useState<string>(() => defaultPasskeyLabel(navigator.userAgent));
  const [removing, setRemoving] = useState<SignInCredential | null>(null);

  if (!k.account) return null;
  if (k.freshPhrase) {
    return (
      <div className="p-3 rounded-lg bg-background/50">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
          <RecoveryPhrasePanel words={k.freshPhrase} account={k.account.username} server={k.account.tenant} onDone={(checked: boolean) => { void k.finishPhrase(checked); }} />
        </Suspense>
      </div>
    );
  }

  // aria-disabled while the devices are asked about: a disabled button would drop the keyboard.
  const newPhrase: { disabled: boolean; 'aria-disabled': boolean } = { disabled: k.busy && !k.checkingDevices, 'aria-disabled': k.checkingDevices };
  const newPhraseIcon: JSX.Element = k.checkingDevices
    ? <Trace className="h-4 w-4" label={null} /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />;
  const keys: SignInCredential[] = k.listing?.keys ?? [];
  const add = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (await k.add(label.trim())) setLabel(defaultPasskeyLabel(navigator.userAgent));
  };

  return (
    <div className="space-y-3" data-testid="sign-in-keys">
      <div className="flex items-center gap-2 text-sm font-medium text-foreground/80">
        <KeyRound className="h-4 w-4 text-primary-accent" aria-hidden="true" />
        {PASSKEY_COPY.sectionTitle}
      </div>
      <p className="text-xs text-muted-foreground">{SIGN_IN_COPY.addKeyBody}</p>

      {k.phraseRisk !== null && <NewPhraseRiskPanel risk={k.phraseRisk} busy={k.busy} onMake={() => { void k.regenerateAnyway(); }} onCancel={() => { opener.kept(); k.keepPhrase(); }} />}

      {k.phraseUnchecked && k.newPhraseHeldBack !== null && k.phraseRisk === null && (
        <div className="space-y-2 p-3 rounded-lg border border-warning/30 bg-warning/10" data-testid="recovery-phrase-unchecked">
          <p className="flex gap-2 text-sm text-foreground">
            <TriangleAlert className="h-4 w-4 shrink-0 mt-0.5 text-warning-emphasis" aria-hidden="true" />{k.newPhraseHeldBack ? PHRASE_COPY.uncheckedHeldBack : PHRASE_COPY.uncheckedReminder}
          </p>
          {!k.newPhraseHeldBack && <Button type="button" size="sm" variant="outline" className="gap-2 min-h-[44px] aria-disabled:opacity-50" {...newPhrase}
            onClick={() => { opener.opened('recovery-phrase-unchecked-fix'); void k.regeneratePhrase(); }} data-testid="recovery-phrase-unchecked-fix">
            {newPhraseIcon}{PHRASE_COPY.uncheckedFix}
          </Button>}
        </div>
      )}

      {k.listing === null ? (
        <div className="space-y-2 p-3 rounded-lg bg-background/50">
          <p className="text-xs text-muted-foreground">{SIGN_IN_COPY.stepUpBody}</p>
          <Button type="button" size="sm" variant="outline" disabled={k.busy} onClick={() => { void k.show(); }} data-testid="show-sign-in-keys">
            {SIGN_IN_COPY.showKeys}
          </Button>
        </div>
      ) : (<>
        {keys.length > 0 && (
          <ul className="space-y-2" aria-label="Your security keys">
            {keys.map((key: SignInCredential) => (
              <CredentialRow key={key.id} credential={key} busy={k.busy}
                onRename={(next: string) => k.rename(key.id, next)} onRemove={() => setRemoving(key)} />
            ))}
          </ul>
        )}

        {!k.available ? (
          <p className="text-xs text-muted-foreground">{PASSKEY_COPY.unavailableHere}</p>
        ) : (
          <form onSubmit={(e) => { void add(e); }} className="space-y-2 p-3 rounded-lg bg-background/50">
            <Label htmlFor="new-passkey-label" className="text-sm font-medium">Name this key</Label>
            <Input id="new-passkey-label" value={label} maxLength={64} onChange={(e) => setLabel(e.target.value)} />
            <p className="text-xs text-muted-foreground">{PASSKEY_COPY.pinNote}</p>
            <Button type="submit" size="sm" disabled={k.busy || !label.trim()} data-testid="add-passkey">{PASSKEY_COPY.addButton}</Button>
          </form>
        )}

        <div className="space-y-2 p-3 rounded-lg bg-background/50">
          <p className="text-sm font-medium">{SIGN_IN_COPY.policyTitle}</p>
          <PolicyChoice id="settings" value={k.listing.policy} options={POLICIES} disabled={k.busy}
            onChange={(next: SignInPolicy) => { void k.setPolicy(next); }} />
        </div>

        <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-background/50">
          <div>
            <p className="text-sm font-medium">{PHRASE_COPY.settingsTitle}</p>
            <p className="text-xs text-muted-foreground" data-testid="recovery-phrase-state">
              {`${PHRASE_COPY.settingsBody} ${PHRASE_COPY.regenerateWarning}`}
            </p>
          </div>
          <Button type="button" size="sm" variant="outline" className="gap-2 shrink-0 min-h-[44px] aria-disabled:opacity-50" {...newPhrase} disabled={newPhrase.disabled || k.phraseRisk !== null}
            onClick={() => { opener.opened('regenerate-recovery-phrase'); void k.regeneratePhrase(); }} data-testid="regenerate-recovery-phrase">
            {newPhraseIcon}{PHRASE_COPY.regenerate}
          </Button>
        </div>
      </>)}

      <p role="status" className="text-xs text-muted-foreground" data-testid="sign-in-keys-status">{k.message ?? ''}</p>

      <StepUpDialog open={stepUp.open} username={k.account?.username} keyAvailable={k.available} onConfirm={stepUp.confirm} onCancel={stepUp.cancel} />
      <AlertDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this key?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing ? removeCopy(removing.label) : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction data-testid="confirm-remove-key" onClick={() => { if (removing) void k.remove(removing.id); setRemoving(null); }}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
