/**
 * The first screen. A device that already has accounts opens on them ("Welcome back", one card
 * each); a new one gets a short headline and two buttons, Sign in and Create an account. The
 * encryption statement and the legal links are on both.
 *
 * It led with "The World's First Post-Quantum Virtual Workspace" whoever was looking, with four
 * actions in three styles, the accounts behind the third.
 *
 * Drawing only: which accounts there are and what the buttons start is the page's (pages/Landing).
 */
import { lazy, Suspense, type LazyExoticComponent } from 'react';
import { Link } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { LegalLinks } from '@/components/terms/LegalLinks';
import { ManageAccountsButton } from '@/components/ManageAccountsButton';
import { InstallAppButton } from '@/components/pwa/InstallAppButton';
import { CreateWorkspaceCta } from '@/components/create-workspace/CreateWorkspaceCta';
import { SignedOutNotice } from '@/components/signed-out/SignedOutNotice';
import { BROWSER_ONBOARDING_STORE } from '@/components/mobile-onboarding/browser-onboarding-store';
import { LazyAgentDownloadChip } from '@/components/agent-setup/LazyAgentDownloadChip';
import ROUTE_PATHS from '@/app-route-paths.json';
import type { WelcomeBack as WelcomeBackList } from './WelcomeBack';
import type { FirstScreenAccounts } from './use-first-screen-accounts';
import { ACCOUNT_LIST } from './account-list';
import { useBottomNoticeInset } from '@/hooks/use-bottom-notice-inset';
import { bottomNoticeInset } from '@/lib/bottom-notice-inset';

// The cards, their sign-out and its dialogs load for a device that has accounts, off the path every
// first visit pays for. Until they arrive each account's place is held at the card's own height, so
// nothing below moves when they do.
const WelcomeBack: LazyExoticComponent<typeof WelcomeBackList> = lazy(() => import('./WelcomeBack').then((m) => ({ default: m.WelcomeBack })));
const CARD_PLACE: string = 'min-h-[64px] rounded-[14px] border border-border bg-card max-md:min-h-[68px]';

interface FirstScreenProps {
  accounts: FirstScreenAccounts;
  /** The ordinary sign-in: any account. */
  onSignIn: () => void;
  /** A saved account's card: its sign-in, starting with its name and server. */
  onSignInAs: (username: string, server: string) => void;
  onCreateAccount: () => void;
}

export function FirstScreen({ accounts, onSignIn, onSignInAs, onCreateAccount }: FirstScreenProps): JSX.Element {
  const returning: boolean = accounts.count > 0;
  // A floating agent notice covers the bottom of the screen: the legal links are kept above it.
  const inset: number = useBottomNoticeInset(bottomNoticeInset);
  return (
    // One centred column on the look's ground. Scrolls when taller than the screen.
    <div data-surface="ground" style={inset > 0 ? { paddingBottom: `${inset}px` } : undefined} className="flex h-dvh w-full flex-col items-center gap-[22px] overflow-y-auto overflow-x-hidden bg-background px-[16px] pb-[max(16px,env(safe-area-inset-bottom))] pt-[max(28px,env(safe-area-inset-top))] md:gap-[28px] md:px-[20px] md:pb-[24px] md:pt-[48px]">
      <CitadelLogo variant="horizontal" height={30} className="shrink-0" />

      {/* <main>, not <div>: axe flags the heading and the buttons as "content not contained by
          landmarks". The legal links below are a navigation landmark of their own. */}
      <main className={returning ? 'flex w-full max-w-[440px] flex-col gap-[14px]' : 'flex w-full max-w-[560px] flex-col items-center gap-[16px] text-center'} data-testid="first-screen" data-returning={returning}>
        {returning ? (
          <>
            <h1 className="text-center text-[26px] font-bold leading-[1.15] tracking-tight text-foreground">Welcome back</h1>
            <p className="-mt-[6px] text-center text-[15px] text-muted-foreground">Pick up where you left off.</p>
            <Suspense fallback={<ul aria-hidden="true" className={ACCOUNT_LIST}>{Array.from({ length: accounts.count }, (_: unknown, place: number) => <li key={place} className={CARD_PLACE} />)}</ul>}>
              <WelcomeBack accounts={accounts} onSignIn={onSignInAs} />
            </Suspense>
          </>
        ) : (
          <>
            <h1 className="text-[32px] font-bold leading-[1.08] tracking-tight text-foreground md:text-[40px]">
              Your team&apos;s work, <span className="text-primary-accent">encrypted</span> for what comes next
            </h1>
            <p className="text-[15px] text-muted-foreground">Spaces, chat, calls, files and documents in one place, protected with post-quantum cryptography.</p>
          </>
        )}

        {/* One filled button on a new device; with accounts listed, the cards lead and both of these are quiet. */}
        <div className="flex flex-wrap justify-center gap-[8px] max-[380px]:flex-col">
          <Button onClick={onSignIn} data-testid="sign-in-button" variant={returning ? 'secondary' : 'default'} className="h-[44px] rounded-[10px] px-[20px] text-[14px] font-semibold">
            {returning ? 'Use another account' : 'Sign in'}
          </Button>
          <Button onClick={onCreateAccount} data-testid="create-account-button" variant={returning ? 'secondary' : 'outline'} className="h-[44px] rounded-[10px] px-[20px] text-[14px] font-semibold">
            Create an account
          </Button>
        </div>

        <CreateWorkspaceCta />
        <SignedOutNotice store={BROWSER_ONBOARDING_STORE} />
      </main>

      <p className="flex max-w-[440px] items-start gap-[10px] text-left text-[13px] text-muted-foreground">
        <Shield className="mt-[1px] h-[18px] w-[18px] shrink-0 text-primary-accent" aria-hidden="true" />
        <span>Direct messages, calls and files are post-quantum end-to-end encrypted. Spaces are encrypted in transit to the workspace server.</span>
      </p>

      {/* What belongs to this device, quietly: its saved accounts (to forget one, or when the list could not be read), installing, the agent. */}
      <div className="flex flex-wrap items-center justify-center gap-x-[14px] gap-y-[4px]">
        {/* Nothing to manage on a device with no account on it, unless the list could not be read. */}
        {(returning || accounts.unreadable) && <ManageAccountsButton />}
        <InstallAppButton className="inline-flex min-h-[44px] items-center gap-2 text-[13px] text-muted-foreground hover:text-foreground" />
        <LazyAgentDownloadChip store={BROWSER_ONBOARDING_STORE} />
      </div>

      {/* On a phone, two even columns: wrapped and centred, the six of them fell into ragged rows of three, two and one. */}
      <footer className="mt-auto grid grid-cols-[auto_auto] justify-center gap-x-[28px] md:flex md:gap-x-[18px]">
        <LegalLinks className="contents [&_a]:text-[12px] [&_ul]:contents" />
        <Link to={ROUTE_PATHS.deviceSettings} data-testid="device-settings-link" className="inline-flex min-h-[44px] items-center text-[12px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          Settings for this device
        </Link>
      </footer>
    </div>
  );
}
