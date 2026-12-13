/** Renders a `ConsentFlow`'s current screen and hands the person's choices back to it. */
import { useEffect, useState } from 'react';
import type { ConsentFlow } from './consent-flow';
import type { ConsentPairing } from './consent-pairing';
import type { ConsentScreen } from './consent-state';
import { ConsentPage } from './ConsentPage';
import { AllowStep } from './AllowStep';
import { SignInStep, type SignInStepProps } from './SignInStep';
import { DeviceSignInStep } from './DeviceSignInStep';
import { DoneStep, ProvingStep, RefusedStep } from './OutcomeSteps';

export interface ConsentScreenViewProps {
  readonly screen: ConsentScreen;
  readonly host: string;
  /** The workspace this window signs in to (consentServerAddress). */
  readonly serverAddress: string;
  readonly flow: ConsentFlow | null;
  /** "Sign in with another device" on this window's own agent (consent-pairing.ts); null where it cannot be offered. */
  readonly pairing: ConsentPairing | null;
  /** Closes this window: the only way on from a refusal. */
  readonly close: () => void;
}

type SignInState = Extract<ConsentScreenViewProps['screen'], { step: 'sign-in' }>;

/** The sign-in screen, typed or with another device; either way the flow signs in. */
function SignInScreen({ screen, host, serverAddress, flow, pairing }: Omit<ConsentScreenViewProps, 'screen' | 'close'> & { readonly screen: SignInState }): JSX.Element {
  const [withDevice, setWithDevice] = useState<boolean>(false);
  const where: Pick<SignInStepProps, 'serverAddress' | 'busy' | 'error'> = { serverAddress, busy: screen.busy, error: screen.error };
  if (withDevice) return <DeviceSignInStep {...where} pairing={pairing} onSubmit={(c) => { void flow?.signIn(c); }} onBack={() => setWithDevice(false)} />;
  return <SignInStep {...where} host={host} onSubmit={(c) => { void flow?.signIn(c); }} onWithDevice={() => setWithDevice(true)} />;
}

export function ConsentScreenView({ screen, close, ...where }: ConsentScreenViewProps): JSX.Element {
  const { flow } = where;
  switch (screen.step) {
    case 'proving':
      return <ProvingStep />;
    case 'sign-in':
      return <SignInScreen screen={screen} {...where} />;
    case 'consent':
      return (
        <AllowStep view={screen.view} chosen={screen.chosen} busy={screen.busy}
          onToggle={(g) => flow?.toggle(g)} onAllow={() => { void flow?.allow(); }} onDeny={() => { void flow?.deny(); }} />
      );
    case 'done':
      return <DoneStep outcome={screen.outcome} appName={screen.appName} />;
    case 'refused':
      return <RefusedStep reason={screen.reason} close={close} />;
  }
}

export function ConsentApp({ flow, close, ...where }: Omit<ConsentScreenViewProps, 'screen' | 'flow'> & { readonly flow: ConsentFlow }): JSX.Element {
  const [screen, setScreen] = useState<ConsentScreen>(flow.current);
  useEffect((): (() => void) => {
    const stop: () => void = flow.subscribe(setScreen);
    void flow.start();
    return stop;
  }, [flow]);
  return <ConsentPage host={where.host}><ConsentScreenView screen={screen} {...where} flow={flow} close={close} /></ConsentPage>;
}
