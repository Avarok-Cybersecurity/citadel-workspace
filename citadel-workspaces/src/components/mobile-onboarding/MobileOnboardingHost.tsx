import { useEffect, useRef } from 'react';
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import { RouteFallback } from '@/components/RouteFallback';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { inviteLink } from '@/lib/invite-link';
import { useAgentOptionalHere } from '@/lib/onboarding/agent-optional';
import type { OnboardingStep } from '@/lib/mobile-onboarding/onboarding-machine';
import type { PendingInvite } from '@/lib/mobile-onboarding/invite-handoff';
import { useMobileOnboarding, type MobileOnboarding } from './use-mobile-onboarding';
import type { OnboardingStoreIO } from '@/lib/mobile-onboarding/onboarding-store';
import { InstallStep } from './InstallStep';
import { OpenInstalledAppStep } from './OpenInstalledAppStep';
import { OpenInBrowserStep } from './OpenInBrowserStep';
import { InviteHandoffStep } from './InviteHandoffStep';
import { OnboardingScreen } from './onboarding-ui';

const COPY: typeof AGENT_SETUP_COPY.phone = AGENT_SETUP_COPY.phone;

/** Mounted only while a screen that needs no agent is up, so the connection dialog stays off it. */
function AgentOptional(): null {
  useAgentOptionalHere();
  return null;
}

/**
 * The signed-out half of phone onboarding, in front of the landing page. Every step before the
 * account is a screen of its own; from the account step on, the landing page is the screen, and
 * a known invite opens its join wizard with the address filled in (use-join-link.ts).
 */
export interface MobileOnboardingHostProps {
  children: React.ReactNode;
  pageInvite: PendingInvite | null;
  store: OnboardingStoreIO;
}

export default function MobileOnboardingHost({ children, pageInvite, store }: MobileOnboardingHostProps): JSX.Element {
  const { step, dispatch }: MobileOnboarding = useMobileOnboarding(false, store, pageInvite);
  const navigate: NavigateFunction = useNavigate();
  const opened: React.MutableRefObject<boolean> = useRef<boolean>(false);

  useEffect(() => {
    if (step?.step !== 'account' || step.invite === null || opened.current) return;
    opened.current = true;
    void navigate({ pathname: '/', search: new URL(inviteLink(window.location.origin, step.invite.server)).search }, { replace: true });
    dispatch({ type: 'invite-opened' });
  }, [step, navigate, dispatch]);

  if (step === null) return <RouteFallback />;
  const screen: JSX.Element | null = screenFor(step, dispatch);
  if (screen === null) return <>{children}</>;
  return (
    <>
      <AgentOptional />
      {screen}
    </>
  );
}

function screenFor(step: OnboardingStep, dispatch: MobileOnboarding['dispatch']): JSX.Element | null {
  switch (step.step) {
    case 'unsupported-platform':
      return <OnboardingScreen step={step.step} heading={COPY.unsupported.heading}><p className="text-sm text-muted-foreground">{COPY.unsupported.body}</p></OnboardingScreen>;
    case 'open-in-browser':
      return <OpenInBrowserStep step={step} />;
    case 'install':
      return <InstallStep step={step} dispatch={dispatch} />;
    case 'open-installed-app':
      return <OpenInstalledAppStep step={step} dispatch={dispatch} />;
    case 'invite-handoff':
      return <InviteHandoffStep dispatch={dispatch} />;
    case 'agent-unavailable':
      return <OnboardingScreen step={step.step} heading={COPY.agentUnavailable.heading}><p className="text-sm text-muted-foreground">{COPY.agentUnavailable.body}</p></OnboardingScreen>;
    case 'not-needed':
    case 'account':
    case 'persist-storage':
    case 'notifications':
    case 'done':
      return null;
  }
}
