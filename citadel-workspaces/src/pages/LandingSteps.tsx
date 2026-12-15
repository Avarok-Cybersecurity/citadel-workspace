import { ServerConnect } from "@/components/ServerConnect";
import { SecurityAndProfileSteps } from "@/components/SecurityAndProfileSteps";
import type { RegistrationChoices } from "@/components/registration-choices";

/**
 * The registration overlays, by step. The sign-in is not one of them: it is in the first screen's
 * card (LandingSignIn.tsx).
 *
 * Split out of `Landing.tsx` when that file - already carrying a length
 * exemption - grew past it again. An exact piecewise move: the markup is
 * unchanged and every value it uses arrives as a prop, so this decides nothing
 * that the page did not decide before.
 */
export interface LandingStepsProps {
  currentStep: 'none' | 'server' | 'security' | 'join' | 'login';
  setCurrentStep: (step: 'none' | 'server' | 'security' | 'join' | 'login') => void;
  serverAddress: string;
  serverPassword: string;
  choices: RegistrationChoices;
  handleServerNext: (address: string, password: string) => void;
  handleSecurityBack: () => void;
  handleJoinNext: (cid: string) => void;
  handleJoinBack: () => void;
}

export function LandingSteps({
  currentStep,
  setCurrentStep,
  serverAddress,
  serverPassword,
  choices,
  handleServerNext,
  handleSecurityBack,
  handleJoinNext,
  handleJoinBack,
}: LandingStepsProps): JSX.Element {
  return (
    <>
      {currentStep === 'server' && (
        <ServerConnect
          onNext={handleServerNext}
          onCancel={() => setCurrentStep('none')}
          initialAddress={serverAddress}
          initialPassword={serverPassword}
        />
      )}
      {(currentStep === 'security' || currentStep === 'join') && (
        <SecurityAndProfileSteps
          step={currentStep}
          choices={choices}
          serverAddress={serverAddress}
          serverPassword={serverPassword}
          onSecurityBack={handleSecurityBack}
          onSecurityChosen={() => setCurrentStep('join')}
          onJoinBack={handleJoinBack}
          onJoined={handleJoinNext}
        />
      )}
    </>
  );
}
