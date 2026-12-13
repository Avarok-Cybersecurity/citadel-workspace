/** Renders a `ConsentFlow`'s current screen and hands the person's choices back to it. */
import { useEffect, useState } from 'react';
import type { ConsentFlow } from './consent-flow';
import type { ConsentScreen } from './consent-state';
import { ConsentPage } from './ConsentPage';
import { AllowStep } from './AllowStep';
import { SignInStep } from './SignInStep';
import { DoneStep, ProvingStep, RefusedStep } from './OutcomeSteps';

export interface ConsentScreenViewProps {
  readonly screen: ConsentScreen;
  readonly host: string;
  /** The workspace this window signs in to (consentServerAddress). */
  readonly serverAddress: string;
  readonly flow: ConsentFlow | null;
  /** Closes this window: the only way on from a refusal. */
  readonly close: () => void;
}

export function ConsentScreenView({ screen, host, serverAddress, flow, close }: ConsentScreenViewProps): JSX.Element {
  switch (screen.step) {
    case 'proving':
      return <ProvingStep />;
    case 'sign-in':
      return <SignInStep host={host} serverAddress={serverAddress} busy={screen.busy} error={screen.error} onSubmit={(c) => { void flow?.signIn(c); }} />;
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

export function ConsentApp({ flow, close, ...where }: { readonly flow: ConsentFlow; readonly host: string; readonly serverAddress: string; readonly close: () => void }): JSX.Element {
  const [screen, setScreen] = useState<ConsentScreen>(flow.current);
  useEffect((): (() => void) => {
    const stop: () => void = flow.subscribe(setScreen);
    void flow.start();
    return stop;
  }, [flow]);
  return <ConsentPage host={where.host}><ConsentScreenView screen={screen} {...where} flow={flow} close={close} /></ConsentPage>;
}
