import { useNavigate } from "react-router-dom";
import { useRegistrationChoices, type RegistrationChoices } from "@/components/registration-choices";
import { LazyLandingSteps as LandingSteps } from "./lazy-landing-steps";
import { lazy, Suspense, useCallback, useEffect, useState, type LazyExoticComponent } from "react";
import { postAuthSetup } from '@/lib/post-auth-setup';
import { FirstScreen } from '@/components/first-screen/FirstScreen';
import { firstScreenLayout } from '@/components/first-screen/first-screen-settle';
import { MaskedSignInForm } from '@/components/first-screen/SignInSilhouette';
import { detectDeviceProfile, readDeviceSignals } from '@/lib/mobile-onboarding/device-profile';
import type { LandingSignInProps } from './LandingSignIn';
import { useFirstScreenAccounts, type FirstScreenAccounts } from '@/components/first-screen/use-first-screen-accounts';
import { getWorkspacePath } from "@/lib/workspace-navigation";
import { debugLog } from '@/lib/debug-config';
import { useToast } from '@/hooks/use-toast';
import { toastError } from '@/lib/toast-helpers';
import type { NavigateFunction } from 'react-router';
import { OnboardingIntent } from '@/components/onboarding/OnboardingIntent';
import { useOnboardingIntent } from '@/hooks/useOnboardingIntent';
import { useAgentGatedStep } from '@/hooks/use-agent-gate';
import type { OnboardingIntentState } from '@/hooks/useOnboardingIntent';
import { useLinkedLogin } from './use-account-link';
import { usePendingRedirectSignIn } from './use-pending-redirect-sign-in';
import { resolvePendingRedirect } from '@/lib/share/resolve-here';
import { useInterruptedRecovery } from './use-interrupted-recovery';
import { useJoinLink } from './use-join-link';
import { MobileOnboardingGate } from '@/components/mobile-onboarding/MobileOnboardingGate';

// The sign-in form and all it brings, fetched as the page opens and drawn in the card when it arrives;
// until then the card holds the form's shape.
const loadSignIn = (): Promise<{ default: (props: LandingSignInProps) => JSX.Element }> => import('./LandingSignIn');
const LandingSignIn: LazyExoticComponent<(props: LandingSignInProps) => JSX.Element> = lazy(loadSignIn);

export const Landing: () => JSX.Element = (): JSX.Element => {
  const navigate: NavigateFunction = useNavigate();
  const { toast } = useToast();
  const [currentStep, setCurrentStep] = useState<'none' | 'server' | 'security' | 'join' | 'login'>('none');
  // The security chosen and the profile typed; see SecurityAndProfileSteps.
  const choices: RegistrationChoices = useRegistrationChoices();
  const clearProfileDraft: () => void = choices.clearProfileDraft;
  // The accounts this device knows: with any, the page says "Welcome back" and lists them.
  const accounts: FirstScreenAccounts = useFirstScreenAccounts();
  // The card's quiet line names what is being waited for: the installed agent on a computer, the page's own on a phone.
  const [computer] = useState<boolean>((): boolean => detectDeviceProfile(readDeviceSignals(navigator)).kind === 'desktop');
  useEffect((): void => { loadSignIn().catch((error: unknown): void => debugLog('Landing', 'The sign-in form could not be fetched ahead', error)); }, []);

  // Server connection data lifted to Landing state to avoid React Query GC eviction
  const [serverAddress, setServerAddress] = useState('');
  const [serverPassword, setServerPassword] = useState('');

  useJoinLink(useCallback((): void => setCurrentStep('server'), []), setServerAddress, currentStep !== 'none' && currentStep !== 'login');

  // The landing page used to call `listKnownServers({ cid: "0" })` here on
  // mount and DISCARD the result. `checkForServers` checked nothing: nothing
  // read what it returned, and nothing rendered from it.
  //
  // It was not free. That request is `LocalDBGetAllKV`, which has no
  // key-listing form -- it returns every key's VALUE in bucket 0, shared across
  // every account on the device: every message page, every document snapshot,
  // the session list. On a few accounts with some history that is megabytes,
  // materialised at the WASM boundary as one boxed JS array element per byte,
  // on first paint, before the user has done anything.
  //
  // `Connect.tsx` is where the known-server list is actually read, and it asks
  // for it there.

  const handleServerNext = (address: string, password: string): void => {
    setServerAddress(address);
    setServerPassword(password);
    setCurrentStep('security');
  };
  const handleSecurityBack = (): void => setCurrentStep('server');
  // Both success paths: set the session up, then open the secure link the visitor came with, if any.
  const finishAuth: (failTitle: string, failDetail: string) => (cid: string) => Promise<void> = (failTitle: string, failDetail: string) => async (cid: string): Promise<void> => {
    debugLog('Landing', `[Landing] signed in with cid: ${cid}`);
    try {
      await postAuthSetup(BigInt(cid));
      await resolvePendingRedirect(navigate, getWorkspacePath());
    } catch (error) {
      debugLog('Landing', `${failTitle}:`, error);
      toastError(toast, failTitle, error instanceof Error ? error.message : failDetail);
    }
  };
  const handleJoinNext: (cid: string) => Promise<void> = finishAuth("Setup failed", "Failed to load workspace after registration");
  const handleJoinBack = (): void => setCurrentStep('security');
  const beginWizard: () => void = useCallback((): void => {
    clearProfileDraft();
    // Allow joining new workspaces regardless of existing sessions (Slack-like multi-workspace)
    setCurrentStep('server');
  }, [clearProfileDraft]);

  // Production only: ask which job the user is here to do before the wizard,
  // so the master password is named before it is needed rather than after.
  const intent: OnboardingIntentState = useOnboardingIntent(beginWizard, navigate);
  const startRegistration: () => void = intent.request;

  // Both buttons on this screen need the agent; see use-agent-gate.ts.
  const startLogin: () => void = useAgentGatedStep(setCurrentStep, 'login', 'none');
  const { linkedUsername, linkedServer, startPlainLogin, startLoginAs } = useLinkedLogin(startLogin, currentStep === 'login');
  const handleLoginNext: (cid: string) => Promise<void> = finishAuth("Sign-in setup failed", "Failed to load workspace after sign-in");
  // A secure link opened signed out: sign-in first, its server ready for a join.
  usePendingRedirectSignIn(startLogin, setServerAddress);

  useInterruptedRecovery(startPlainLogin);

  // The form is the card on a device with no accounts; on one with accounts it takes the cards'
  // place when asked for, with a way back to them. Only an asked-for sign-in starts with a name.
  const signingIn: boolean = currentStep === 'login';
  const returning: boolean = firstScreenLayout(accounts.settled, accounts.count) === 'returning';
  const leaveSignIn = (): void => setCurrentStep('none');
  // Under the join dialog the card holds the form's still shape, not the form: the dialog's fields share
  // its ids (#password), and a page with two of one id labels and finds the wrong field.
  const registering: boolean = currentStep !== 'none' && currentStep !== 'login';
  const signIn: JSX.Element = registering ? <MaskedSignInForm shimmer={false} slot={null} /> : (
    <Suspense fallback={<MaskedSignInForm shimmer={false} slot={null} />}>
      <LandingSignIn key={signingIn ? `${linkedUsername ?? ''}@${linkedServer ?? ''}` : 'plain'} onSignedIn={handleLoginNext}
        onCancel={returning ? leaveSignIn : undefined} onLeave={leaveSignIn} focusOnOpen={signingIn}
        username={signingIn ? linkedUsername : undefined} scope={signingIn ? linkedServer : undefined} isBack={signingIn && accounts.isLive(linkedUsername, linkedServer)} />
    </Suspense>
  );

  return (
    <MobileOnboardingGate>
    <FirstScreen accounts={accounts} computer={computer} signIn={signIn} formOpen={signingIn} onSignIn={startPlainLogin} onSignInAs={startLoginAs} onCreateAccount={startRegistration} />
    <OnboardingIntent open={intent.open} onChoose={intent.resolve} onDismiss={intent.resolve} />
      <LandingSteps
        currentStep={currentStep}
        setCurrentStep={setCurrentStep}
        serverAddress={serverAddress}
        serverPassword={serverPassword}
        choices={choices}
        handleServerNext={handleServerNext}
        handleSecurityBack={handleSecurityBack}
        handleJoinNext={handleJoinNext}
        handleJoinBack={handleJoinBack}
      />
    </MobileOnboardingGate>
  );
};

export default Landing;
