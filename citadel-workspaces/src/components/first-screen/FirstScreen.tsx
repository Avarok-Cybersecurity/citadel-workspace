/**
 * The first screen (owner-approved design, 2026-12-14). Everything is drawn from the first frame:
 * the logo, the statement, the encryption note, the footer, and the card (FirstScreenCard), where
 * the waiting happens. On a computer two columns from lg, the statement on the left and the card
 * on the right; on a tablet one, the statement over the card; on a phone one, the card first.
 *
 * It had the logo at the top and the encryption note at the bottom with nothing between them until
 * the agent answered, and the sign-in a dialog opened from a button.
 *
 * Drawing only: which accounts there are and what the buttons start is the page's (pages/Landing).
 */
import { lazy, Suspense, useRef, type LazyExoticComponent, type MouseEvent, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { LegalLinks } from '@/components/terms/LegalLinks';
import { ManageAccountsButton } from '@/components/ManageAccountsButton';
import { InstallAppButton } from '@/components/pwa/InstallAppButton';
import { SignedOutNotice } from '@/components/signed-out/SignedOutNotice';
import { BROWSER_ONBOARDING_STORE } from '@/components/mobile-onboarding/browser-onboarding-store';
import { LazyAgentDownloadChip } from '@/components/agent-setup/LazyAgentDownloadChip';
import ROUTE_PATHS from '@/app-route-paths.json';
import { usePublishedHeight } from '@/hooks/use-published-height';
import type { FirstScreenAccounts } from './use-first-screen-accounts';
import type { SavedAccountCard } from '@/lib/first-screen/saved-accounts';
import { firstScreenLayout, REDRAW_TAP_GUARD_MS, useRedrawTapGuard, type FirstScreenLayout } from './first-screen-settle';
import { useCardWait, type CardWait } from './first-screen-wait';
import { useFirstScreenVoice } from './use-first-screen-voice';
import { FirstScreenCard } from './FirstScreenCard';

/** Why signing in may not work: the kill switch of an earlier tunnel. Its own chunk, in a build with the VPN alone. */
const VpnBlockNotice: LazyExoticComponent<() => JSX.Element | null> | null = __VPN__ ? lazy(() => import('@/components/vpn-block/VpnBlockNotice')) : null;

interface FirstScreenProps {
  accounts: FirstScreenAccounts;
  /** A computer reaches its installed agent; a phone starts the one in the page. */
  computer: boolean;
  /** The sign-in form, drawn in the card (see FirstScreenCard). */
  signIn: JSX.Element;
  /** The form was asked for on a device with accounts: by "Use another account" or an account's card. */
  formOpen: boolean;
  /** "Use another account": the ordinary sign-in, any account. */
  onSignIn: () => void;
  /** A saved account's card: its sign-in, starting with its name and server. */
  onSignInAs: (username: string, server: string) => void;
  onCreateAccount: () => void;
}

/**
 * The left column on a computer, centred against the card: spacer rows above and below take what the
 * card adds. From lg: at 768 the 420px card left the statement a column one or two words wide, so a
 * tablet stacks it over the card instead.
 */
const COLUMNS: string =
  'lg:grid-cols-[minmax(0,520px)_auto] lg:grid-rows-[1fr_auto_auto_auto_auto_1fr] lg:gap-x-[112px] lg:gap-y-[20px] ' +
  "lg:[grid-template-areas:'._card'_'title_card'_'lede_card'_'note_card'_'chips_card'_'._card']";
/** A laptop's short screen (1280×800): the header and the page's margins give up room, so the card fits above the fold. */
const SHORT_HEADER: string = 'lg:[@media(max-height:860px)]:h-[56px]';
const SHORT_MAIN: string = 'lg:[@media(max-height:860px)]:py-[8px]';
const CHIP: string = 'inline-flex min-h-[44px] items-center gap-[8px] rounded-full border border-border px-[16px] text-[13px] font-medium text-foreground hover:bg-primary-accent/15';

/** The accounts whose card says "Signed out" itself. */
function signedOutOnCards(accounts: FirstScreenAccounts): ReadonlySet<string> {
  return new Set(accounts.saved.filter((card: SavedAccountCard): boolean => card.state === 'out').map((card: SavedAccountCard): string => card.username));
}

export function FirstScreen({ accounts, computer, signIn, formOpen, onSignIn, onSignInAs, onCreateAccount }: FirstScreenProps): JSX.Element {
  const layout: FirstScreenLayout = firstScreenLayout(accounts.settled, accounts.count);
  const returning: boolean = layout === 'returning';
  const wait: CardWait = useCardWait(layout === 'pending');
  useFirstScreenVoice(layout, wait);
  // A tap aimed at a button the redraw has just moved must not land on what is there now.
  const dropTapAimedAtOldLayout: (event: MouseEvent) => void = useRedrawTapGuard(layout, REDRAW_TAP_GUARD_MS);
  // What floats at the bottom (a notice, a toast) stands above the legal links: index.css reads it.
  const footer: RefObject<HTMLElement> = useRef<HTMLElement>(null);
  usePublishedHeight(footer, true, '--page-bottom-room');
  return (
    <div data-surface="ground" className="flex h-dvh w-full flex-col overflow-y-auto overflow-x-hidden bg-background px-[16px] pb-[max(8px,env(safe-area-inset-bottom))] pt-[max(24px,env(safe-area-inset-top))] md:px-[36px] md:pb-[12px] md:pt-0">
      {/* The banner stack (OfflineBanner, the update banner in it) is in the flow here: the page moves down by
          its height, which it publishes, so it never sits on the logo or the card. */}
      <div aria-hidden="true" className="h-[var(--page-top-room)] shrink-0" data-testid="first-screen-banner-room" />
      <header className={`flex shrink-0 items-center justify-center md:h-[76px] md:justify-start ${SHORT_HEADER}`}>
        <CitadelLogo variant="horizontal" height={computer ? 30 : 26} className="shrink-0" />
      </header>

      {/* <main>, not <div>: axe flags content outside landmarks. The legal links are a navigation landmark of their own. */}
      <main className={`mx-auto grid w-full flex-1 grid-cols-[minmax(0,1fr)] content-center items-center gap-[16px] py-[16px] md:w-[420px] md:py-[24px] lg:w-auto ${SHORT_MAIN} ${COLUMNS}`}
        data-testid="first-screen" data-returning={returning} data-layout={layout} onClickCapture={dropTapAimedAtOldLayout}>
        <h1 className="text-[44px] font-bold leading-[1.08] tracking-[-0.02em] text-foreground [text-wrap:balance] max-md:sr-only lg:[grid-area:title]">
          Your team&apos;s work, encrypted for what comes next
        </h1>
        <p className="text-[16px] leading-[24px] text-muted-foreground max-md:hidden lg:[grid-area:lede]">
          Spaces, chat, calls, files and documents in one place, protected with post-quantum cryptography.
        </p>

        <div className="flex w-full flex-col gap-[16px] lg:[grid-area:card]">
          {VpnBlockNotice !== null && <Suspense fallback={null}><VpnBlockNotice /></Suspense>}
          <SignedOutNotice store={BROWSER_ONBOARDING_STORE} onCards={signedOutOnCards(accounts)} />
          <FirstScreenCard layout={layout} wait={wait} computer={computer} accounts={accounts} signIn={signIn} formOpen={formOpen}
            onSignIn={onSignIn} onSignInAs={onSignInAs} onCreateAccount={onCreateAccount} />
        </div>

        {/* What belongs to this device: the agent, installing, its saved accounts (to forget one, or when the list
            could not be read). Before the note on a phone, so with many accounts they stay above the fold. */}
        <div className="flex flex-wrap items-center gap-[8px] max-lg:justify-center lg:[grid-area:chips]">
          <LazyAgentDownloadChip store={BROWSER_ONBOARDING_STORE} />
          <InstallAppButton className={CHIP} />
          {/* Nothing to manage on a device with no account on it, unless the list could not be read. */}
          {(returning || accounts.unreadable) && <ManageAccountsButton />}
        </div>
        <p className="flex items-start gap-[10px] text-[13px] leading-[19px] text-muted-foreground max-lg:max-w-[420px] lg:[grid-area:note]">
          <Shield className="mt-[1px] h-[18px] w-[18px] shrink-0 text-primary-accent" aria-hidden="true" />
          <span>Direct messages, calls and files are post-quantum end-to-end encrypted. Spaces are encrypted in transit to the workspace server.</span>
        </p>
      </main>

      {/* On a phone, two even columns: wrapped and centred, the six of them fell into ragged rows of three, two and one. */}
      <footer ref={footer} className="grid shrink-0 grid-cols-[auto_auto] justify-center gap-x-[28px] md:flex md:flex-wrap md:gap-x-[22px]">
        <LegalLinks className="contents [&_a]:whitespace-nowrap [&_a]:text-[12px] [&_ul]:contents" />
        <Link to={ROUTE_PATHS.deviceSettings} data-testid="device-settings-link" className="inline-flex min-h-[44px] items-center whitespace-nowrap text-[12px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          Settings for this device
        </Link>
      </footer>
    </div>
  );
}
