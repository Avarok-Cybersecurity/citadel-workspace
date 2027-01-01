import { Trace } from '@/components/loading/Trace';
import { LoginAdvancedOptions } from "./LoginAdvancedOptions";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { User, LogIn } from "lucide-react";
import { SecuritySettings, SecuritySettingsValues } from "./SecuritySettings";
import { useLoginHandler, type LoginHandler } from "./useLoginHandler";
import { SignInAccounts, SignInScopeLine } from "./sign-in/SignInAccounts";
import { scopeDescribedBy, scopedSubmit, useSignInScope, type SignInScope } from "./sign-in/useSignInScope";
import { PASSWORD_THEN_KEY, passkeyAction, passkeyOffer, type PasskeyAction } from "./passkey/passkey-offer";
import { LoginFactorFields } from "./LoginFactorFields";
import { LoginBack } from "./LoginBack";
import { useAccountRecovery, type AccountRecovery } from "./recovery/use-account-recovery";
import { useSignInHints } from "./sign-in/useSignInHints";
import { passkeysAvailableHere } from "@/lib/passkey";
import type { SignInHint } from "@/lib/sign-in";
import { AdmissionCheck } from "./admission/AdmissionCheck";
import { useAdmissionGate, type AdmissionGate } from "./admission/useAdmissionGate";
import { useAccountServer } from "./admission/useAccountServer";
import { useSignInLevel } from "./security/useSignInLevel";
import { ADMISSION_ACTION } from "@/lib/admission/copy";
import { useSignedOutAccounts } from "./signed-out/use-signed-out-accounts";
import type { SignedOutSession } from 'citadel-workspace-client-ts';
import { SIGN_IN_WITH_DEVICE } from "@/lib/device-pairing/entry-copy";
import { RECOVER_COPY } from "@/lib/recovery/copy";
import { SignInAside, signInAside, type SignInAsideKind } from "./sign-in/SignInAside";
import type { SignInFrame } from "./sign-in/SignInDialog";
import { useLeaveWhenBack } from "./sign-in/use-leave-when-back";
import { SIGN_IN_INPUT, SIGN_IN_LABEL, SIGN_IN_LINK, SIGN_IN_PRIMARY, SignInSlot, SignInTitle } from "./first-screen/SignInCardParts";

interface LoginProps {
  onNext: (connectionId: string) => void;
  /** Back to what the page showed before it; none where the form is the first thing shown (a new device). */
  onCancel?: () => void;
  /** Focus the username as the form opens: it was asked for by a press, not drawn on arrival. */
  focusOnOpen?: boolean;
  /** A username to start with (from an account link); the password is still typed. */
  initialUsername: string | undefined;
  /** Why this sign-in opened, in plain words: given only when there is something to explain. */
  notice?: string;
  /** The server this sign-in is for, when the way in knows it: rows and usernames are held to it. */
  scope?: string;
  /** Take an account open in another window, which then loses it, instead of joining it there. */
  moveHere?: boolean;
  /** The page's own sign-in: a recovery that a reload closed opens in it. */
  resumeRecovery?: boolean;
  /** The account this was opened for is signed in after all (use-leave-when-back.ts). */
  isBack?: boolean;
  /** What holds the form where the host has no card for it (SignInDialog); absent, the host's layout does. */
  Frame?: SignInFrame;
}

export function Login({ onNext, onCancel, focusOnOpen = false, initialUsername, notice, scope: scopedTo, moveHere = false, resumeRecovery = false, isBack = false, Frame }: LoginProps): JSX.Element {
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const [showSecuritySettings, setShowSecuritySettings] = useState(false);
  const [withDevice, setWithDevice] = useState<boolean>(false);

  // The account names its server, which only the agent knows: the check binds to it once it
  // says, and an account the server signed out is told so.
  const [accountServer, setAccountServer] = useState<string | undefined>(undefined);
  const [typed, setTyped] = useState<string>(initialUsername ?? '');
  const signedOut: SignedOutSession[] = useSignedOutAccounts();
  const admission: AdmissionGate = useAdmissionGate(ADMISSION_ACTION.signIn, {
    serverAddress: accountServer, reauth: signedOut.some((a) => a.username === typed), accountNamed: typed !== '',
  });
  const h: LoginHandler = useLoginHandler({ onNext, initialUsername, initialServer: scopedTo ?? null, moveHere, admission });
  const hints: SignInHint[] = useSignInHints();
  const knownServer: string | undefined = useAccountServer(h.username, hints);
  const signInLevel: number | undefined = useSignInLevel(h.username);
  const {
    username, setUsername, error, invalidField, loading, securitySettings, setSecuritySettings,
    handleLogin, handleKeyLogin, mode,
  } = h;
  const recovery: AccountRecovery = useAccountRecovery(resumeRecovery);

  // Offered before a username is typed: this device's sign-in hints (passkey-offer.ts).
  const passkeyAccounts: string[] = passkeyOffer(username, mode, hints);
  const scope: SignInScope = useSignInScope(h.server, h.setServer, username, passkeyAccounts, hints);
  // A known server is the one the check binds to; a scoped sign-in is for that server.
  useEffect((): void => { setAccountServer(scope.server ?? knownServer); setTyped(h.username.trim()); }, [scope.server, knownServer, h.username]);
  const elsewhere: boolean = scope.typed.kind === 'elsewhere';
  const [keyNext, setKeyNext] = useState<string | null>(null);
  const signInAs = (account: string): void => {
    const action: PasskeyAction = passkeyAction(account, hints);
    if (action === 'key-first') void handleKeyLogin(account);
    else { setUsername(account); setKeyNext(account); setTimeout((): void => { document.getElementById('password')?.focus(); }, 0); }
  };

  const handleSecuritySettingsComplete = (values: SecuritySettingsValues): void => {
    // The same fields; enrolment is off unless the panel turned it on (it is Login-only there).
    setSecuritySettings({ ...values, enrolPasskey: values.enrolPasskey ?? false });
    // SecuritySettings calls onComplete INSTEAD of onNext, so this is where Save closes the
    // panel; without it Save stored the values and left the user stranded on it.
    setShowSecuritySettings(false);
  };

  // With the username already known, the field left to fill is the password.
  useEffect((): void => {
    if (initialUsername) document.getElementById('password')?.focus();
    else if (focusOnOpen) document.getElementById('username')?.focus();
  }, [initialUsername, focusOnOpen]);

  const aside: SignInAsideKind | null = signInAside(recovery, h, withDevice);
  useLeaveWhenBack(isBack, aside === null && !loading && h.password === '' && username === (initialUsername ?? ''), onCancel);
  if (aside !== null) {
    return <SignInAside kind={aside} h={h} recovery={recovery} scope={scope.server ?? knownServer ?? null} onNext={onNext} closeDevice={() => setWithDevice(false)} />;
  }
  if (showSecuritySettings) {
    return (
      <SecuritySettings
        onNext={() => setShowSecuritySettings(false)}
        onBack={() => setShowSecuritySettings(false)}
        onComplete={handleSecuritySettingsComplete}
        initialValues={{
          securityLevel: securitySettings.securityLevel,
          secrecyMode: securitySettings.secrecyMode,
          encryptionAlgorithm: securitySettings.encryptionAlgorithm,
          kemAlgorithm: securitySettings.kemAlgorithm,
          sigAlgorithm: securitySettings.sigAlgorithm,
          headerObfuscatorSettings: securitySettings.headerObfuscatorSettings,
          enrolPasskey: securitySettings.enrolPasskey,
        }}
        isFromLogin={true}
        maxSecurityLevel={signInLevel}
      />
    );
  }

  // In the page the first screen's card is its frame (FirstScreenCard); its words and fields are the
  // card's shared parts (SignInCardParts), which its silhouette draws too.
  const form: JSX.Element = (
    <div className="flex flex-col gap-[20px] max-md:gap-[18px]" data-testid="login-form">
      <SignInTitle notice={notice} back={onCancel === undefined ? undefined : <LoginBack onCancel={onCancel} />} />
      <form onSubmit={scopedSubmit(scope, handleLogin)} className="flex flex-col gap-[20px] max-md:gap-[18px]">
        <div className="flex flex-col gap-[16px]">
          <SignInScopeLine scope={scope} />
          {recovery.leftOpen && <p role="status" className="text-[14px] text-muted-foreground" data-testid="login-recovery-left-open">{RECOVER_COPY.leftOpen}</p>}
          <div className="flex flex-col gap-[6px]">
            <label htmlFor="username" className={SIGN_IN_LABEL}>Username</label>
            <div className="relative">
              <User className="absolute left-[12px] top-1/2 h-[16px] w-[16px] -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="username"
                autoComplete="username"
                aria-invalid={invalidField === 'username' || elsewhere ? true : undefined}
                aria-describedby={scopeDescribedBy(scope, error)}
                placeholder="Your username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className={SIGN_IN_INPUT}
              />
            </div>
          </div>

          <SignInAccounts scope={scope} onUse={signInAs} disabled={loading} />
          {keyNext !== null && keyNext === username.trim() && mode === 'password' && (
            <p className="text-[14px] text-muted-foreground" data-testid="login-key-next">{PASSWORD_THEN_KEY}</p>
          )}

          {/* How the account is proved: password, or a key alone. No server address: the SDK pins the
              server in the account at registration and `connect` takes none, so a field here was
              collected and never used to reach anything. Registration still asks. */}
          <LoginFactorFields h={h} keysHere={passkeysAvailableHere()} onRecover={recovery.start} />

          <LoginAdvancedOptions
            isOpen={isAdvancedOpen}
            onToggle={() => setIsAdvancedOpen(!isAdvancedOpen)}
            onConfigureSecurity={() => setShowSecuritySettings(true)}
            securitySettings={securitySettings}
            setSecuritySettings={setSecuritySettings}
            passkeysAvailable={passkeysAvailableHere()}
          />

          <AdmissionCheck gate={admission} />

          {error && (
            <div id="login-error" role="alert" className="flex items-center gap-2 rounded-[10px] border border-destructive/20 bg-destructive/10 p-3 text-[14px] text-destructive-emphasis">
              <div className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-destructive" />
              {error}
            </div>
          )}
        </div>

        <Button
          type="submit"
          data-testid="login-submit"
          className={`${SIGN_IN_PRIMARY} bg-primary text-primary-foreground shadow-lg shadow-primary-accent/20 hover:bg-primary/90`}
          // Not disabled for another server's username: Enter or a press then moves to the notice's choice.
          disabled={loading}
          aria-describedby={elsewhere ? 'login-wrong-server' : undefined}
        >
          {loading ? (
            <>
              <Trace className="h-4 w-4" label={null} />
              Signing in...
            </>
          ) : (
            <>
              <LogIn className="h-4 w-4" aria-hidden="true" />
              {mode === 'key' ? 'Continue with security key' : 'Sign in'}
            </>
          )}
        </Button>
        {/* In the form, as its other way in: offered after a refusal it is a 44px button, not a link. */}
        <SignInSlot>
          <button type="button" className={h.offerDevice ? `${SIGN_IN_LINK} h-[44px] rounded-[10px] border border-border px-[16px]` : SIGN_IN_LINK} onClick={() => setWithDevice(true)} data-testid="login-with-device" data-offered={h.offerDevice}>
            {SIGN_IN_WITH_DEVICE}
          </button>
        </SignInSlot>
      </form>
    </div>
  );
  return Frame === undefined ? form : <Frame onCancel={onCancel}>{form}</Frame>;
}
