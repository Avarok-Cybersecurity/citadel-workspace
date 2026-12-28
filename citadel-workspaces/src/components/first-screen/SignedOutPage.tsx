/**
 * The page outside the workspace shell, in the first screen's look: its ground, its header and, for a
 * page that is one card, its card in the middle (`SignedOutCardPage`). The page scrolls as a document
 * (it prints, and a phone's bars fold away), so the ground is a layer that stays put behind it.
 */
import { useState, type ReactNode } from 'react';
import { detectDeviceProfile, readDeviceSignals } from '@/lib/mobile-onboarding/device-profile';
import { ScreenCard } from './ScreenCard';
import { ScreenHeader } from './ScreenHeader';

export interface SignedOutPageProps {
  logoIsLink: boolean;
  aside: ReactNode;
  children: ReactNode;
}

export function SignedOutPage({ logoIsLink, aside, children }: SignedOutPageProps): JSX.Element {
  const [computer] = useState<boolean>((): boolean => detectDeviceProfile(readDeviceSignals(navigator)).kind === 'desktop');
  return (
    <div className="relative min-h-dvh text-foreground">
      <div aria-hidden="true" data-surface="ground" data-testid="signed-out-ground" className="fixed inset-0 bg-background print:hidden" />
      {/* Room for what is fixed at the top of a page with no app header: banner, strip and pill (--page-top-room). */}
      <div className="relative flex min-h-dvh flex-col px-[16px] pb-[max(16px,env(safe-area-inset-bottom))] pt-[calc(var(--page-top-room)+max(24px,env(safe-area-inset-top)))] md:px-[36px] md:pt-[var(--page-top-room)]">
        <ScreenHeader computer={computer} logoIsLink={logoIsLink} aside={aside} />
        {children}
      </div>
    </div>
  );
}

export interface SignedOutCardPageProps extends SignedOutPageProps {
  /** What the card is called; the page's own h1 stands inside it. */
  label: string;
  /** The card's width from md (ScreenCard). */
  width: string;
}

export function SignedOutCardPage({ label, width, children, ...page }: SignedOutCardPageProps): JSX.Element {
  return (
    <SignedOutPage {...page}>
      <main className="flex flex-1 flex-col items-center justify-center py-[16px] md:py-[24px]">
        <ScreenCard label={label} width={width} testId="signed-out-card" state={undefined} height={null} innerRef={undefined}>
          {children}
        </ScreenCard>
      </main>
    </SignedOutPage>
  );
}
