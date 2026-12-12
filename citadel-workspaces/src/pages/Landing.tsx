import { useNavigate } from "react-router-dom";
import { useRegistrationChoices, type RegistrationChoices } from "@/components/registration-choices";
import { LazyLandingSteps as LandingSteps } from "./lazy-landing-steps";
import { useState, useCallback } from "react";
import { postAuthSetup } from '@/lib/post-auth-setup';
import { FirstScreen } from '@/components/first-screen/FirstScreen';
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
import { useJoinLink } from './use-join-link';
import { MobileOnboardingGate } from '@/components/mobile-onboarding/MobileOnboardingGate';

export const Landing: () => JSX.Element = (): JSX.Element => {
  const navigate: NavigateFunction = useNavigate();
  const { toast } = useToast();
  const [currentStep, setCurrentStep] = useState<'none' | 'server' | 'security' | 'join' | 'login'>('none');
  // The security chosen and the profile typed; see SecurityAndProfileSteps.
  const choices: RegistrationChoices = useRegistrationChoices();
  const clearProfileDraft: () => void = choices.clearProfileDraft;
  // The accounts this device knows: with any, the page says "Welcome back" and lists them.
  const accounts: FirstScreenAccounts = useFirstScreenAccounts();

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

  return (
    <MobileOnboardingGate>
    <FirstScreen accounts={accounts} onSignIn={startPlainLogin} onSignInAs={startLoginAs} onCreateAccount={startRegistration} />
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
        handleLoginNext={handleLoginNext}
        loginUsername={linkedUsername}
        loginScope={linkedServer}
      />
    </MobileOnboardingGate>
  );
};

export default Landing;
