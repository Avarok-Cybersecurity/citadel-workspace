/**
 * The sign-in's steps off its main form: recovering an account, adding a security key after
 * signing in, and signing in with another device. The form itself is in the page (the first
 * screen's card, owner decision 2026-12-14); these open over it as a dialog, as the whole sign-in
 * did before, and give the keyboard back to the form when they close.
 */
import { useDialogOverlay } from '@/hooks/use-dialog-overlay';
import { Card, CardContent } from '@/components/ui/card';
import { AddSecurityKeyCard } from './AddSecurityKeyCard';
import { LoginRecoveryCard, showsRecovery } from '@/components/recovery/LoginRecovery';
import type { AccountRecovery } from '@/components/recovery/use-account-recovery';
import { LazyLoginWithDevice } from '@/components/devices/LazyLoginWithDevice';
import { mapSecuritySettings } from '@/lib/security-utils';
import type { LoginHandler } from '@/components/useLoginHandler';

export type SignInAsideKind = 'recovery' | 'key' | 'device';

/** Which step is open, if any: recovery first, then the key offer, then another device. */
export function signInAside(recovery: AccountRecovery, h: LoginHandler, withDevice: boolean): SignInAsideKind | null {
  if (showsRecovery(recovery)) return 'recovery';
  if (h.keyOffer) return 'key';
  return withDevice ? 'device' : null;
}

const LABEL: Record<SignInAsideKind, string> = { recovery: 'Recover your account', key: 'Add a security key', device: 'Sign in with another device' };

export function SignInAside({ kind, h, recovery, scope, onNext, closeDevice }: {
  kind: SignInAsideKind;
  h: LoginHandler;
  recovery: AccountRecovery;
  scope: string | null;
  onNext: (connectionId: string) => void;
  closeDevice: () => void;
}): JSX.Element {
  // Escape closes the step it is on; the key offer has its own answers and no way past them.
  const dismiss: (() => void) | undefined = kind === 'recovery' ? recovery.cancel : kind === 'device' ? closeDevice : undefined;
  const { ref, dialogProps } = useDialogOverlay({ label: LABEL[kind], onDismiss: dismiss });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" ref={ref} {...dialogProps}>
      {kind === 'recovery' && <LoginRecoveryCard h={h} recovery={recovery} scope={scope} />}
      {kind === 'key' && h.keyOffer && (
        <Card className="w-full max-w-md border-border bg-background shadow-2xl shadow-black/40" data-testid="passkey-enrol">
          <CardContent className="pt-6">
            <AddSecurityKeyCard account={h.keyOffer.account} stepUp={h.keyOffer.stepUp} title={h.keyOffer.title} body={h.keyOffer.body} onFinished={h.keyOffer.finish} />
          </CardContent>
        </Card>
      )}
      {kind === 'device' && <LazyLoginWithDevice securitySettings={mapSecuritySettings(h.securitySettings)} onNext={onNext} onBack={closeDevice} />}
    </div>
  );
}
