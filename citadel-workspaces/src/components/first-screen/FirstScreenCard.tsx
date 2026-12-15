/**
 * The first screen's card (owner-approved design, 2026-12-14): on screen from the first frame, and
 * where the waiting happens. It holds, in turn:
 *  - the sign-in form's silhouette while the device's accounts are not known, with one quiet line
 *    after a second and "Can’t reach Citadel Agent" after the agent grace (SignInSilhouette);
 *  - the sign-in form itself on a device with no accounts: in the page, not a dialog;
 *  - "Welcome back" and the accounts on one that has some, and the form in their place when
 *    "Use another account" is pressed.
 * Above them, on a computer whose Chrome has still to ask about local-network access, "Allow access
 * to Citadel Agent" (connection/AllowAccess.tsx).
 * Its height follows what it holds (use-glide-height.ts), and what fills it in rises (Full) or fades
 * (Lite) into place (first-screen-card.css).
 *
 * The glass is a layer behind the content, not the content's own box: a backdrop filter makes its
 * element the containing block of every fixed descendant, and the dialogs the form and the account
 * cards open (recovery, another device, signing out) would have opened inside the card.
 */
import { lazy, Suspense, useEffect, type LazyExoticComponent } from 'react';
import { Button } from '@/components/ui/button';
import { debugLog } from '@/lib/debug-config';
import type { WelcomeBack as WelcomeBackList } from './WelcomeBack';
import type { FirstScreenAccounts } from './use-first-screen-accounts';
import type { FirstScreenLayout } from './first-screen-settle';
import type { CardWait } from './first-screen-wait';
import { ACCOUNT_LIST } from './account-list';
import { SignInSilhouette } from './SignInSilhouette';
import { CardRule, CreateAccountLine } from './SignInCardParts';
import { useGlideHeight, type GlideHeight } from './use-glide-height';
import { AllowAccess } from '@/components/connection/AllowAccess';

// The cards, their sign-out and its dialogs load for a device that has accounts, off the path every
// first visit pays for. Until they arrive each account's place is held at the card's own height.
const loadWelcomeBack = (): Promise<{ default: typeof WelcomeBackList }> => import('./WelcomeBack').then((m) => ({ default: m.WelcomeBack }));
const WelcomeBack: LazyExoticComponent<typeof WelcomeBackList> = lazy(loadWelcomeBack);
const CARD_PLACE: string = 'min-h-[64px] rounded-[14px] border border-border bg-card max-md:min-h-[68px]';
const STACK: string = 'flex flex-col gap-[20px] max-md:gap-[18px]';

export interface FirstScreenCardProps {
  layout: FirstScreenLayout;
  wait: CardWait;
  /** A computer reaches its installed agent; a phone starts the one in the page. */
  computer: boolean;
  accounts: FirstScreenAccounts;
  /** The sign-in form: the card on a new device, and on a returning one once asked for. */
  signIn: JSX.Element;
  /** "Use another account" (or an account's card) asked for the form. */
  formOpen: boolean;
  onSignIn: () => void;
  onSignInAs: (username: string, server: string) => void;
  onCreateAccount: () => void;
}

function Returning({ accounts, onSignIn, onSignInAs }: Pick<FirstScreenCardProps, 'accounts' | 'onSignIn' | 'onSignInAs'>): JSX.Element {
  return (
    <>
      <div>
        <h2 className="text-[22px] font-bold leading-[28px] tracking-[-0.01em] text-foreground">Welcome back</h2>
        <p className="mt-[4px] text-[14px] leading-[20px] text-muted-foreground">Pick up where you left off.</p>
      </div>
      <Suspense fallback={<ul aria-hidden="true" className={ACCOUNT_LIST}>{Array.from({ length: accounts.count }, (_: unknown, place: number) => <li key={place} className={CARD_PLACE} />)}</ul>}>
        <WelcomeBack accounts={accounts} onSignIn={onSignInAs} />
      </Suspense>
      <Button onClick={onSignIn} data-testid="sign-in-button" variant="secondary" className="h-[44px] w-full rounded-[10px] text-[14px] font-semibold">
        Use another account
      </Button>
    </>
  );
}

function CardContent(p: FirstScreenCardProps): JSX.Element {
  if (p.layout === 'pending') return <SignInSilhouette wait={p.wait} computer={p.computer} />;
  const returning: boolean = p.layout === 'returning';
  return (
    <div className={`${STACK} sign-in-arrive`} key={returning && !p.formOpen ? 'accounts' : 'form'}>
      {returning && !p.formOpen ? <Returning accounts={p.accounts} onSignIn={p.onSignIn} onSignInAs={p.onSignInAs} /> : p.signIn}
      <CardRule />
      <CreateAccountLine question={returning ? 'New workspace?' : 'New to Citadel?'} onCreateAccount={p.onCreateAccount} />
    </div>
  );
}

export function FirstScreenCard(props: FirstScreenCardProps): JSX.Element {
  const { layout } = props;
  // Until the cards are drawn they may be next (accounts the agent names after the cap arrive on a drawn
  // form): fetched now, they come with the redraw itself, inside the tap guard, not a round trip after it.
  useEffect((): void => {
    if (layout !== 'returning') loadWelcomeBack().catch((error: unknown): void => debugLog('FirstScreen', 'The account cards could not be fetched ahead', error));
  }, [layout]);
  const glide: GlideHeight = useGlideHeight();
  return (
    <section aria-label={layout === 'returning' && !props.formOpen ? 'Your accounts' : 'Sign in'} className="relative w-full md:w-[420px] md:shrink-0" data-testid="first-screen-card" data-card={layout === 'pending' ? props.wait : layout}>
      <div data-surface="float" aria-hidden="true" className="absolute inset-0 rounded-[16px] border border-border bg-card shadow-[0_22px_56px_-14px_rgb(0_0_0/0.55)]" />
      <div className="sign-in-glide relative overflow-hidden" style={glide.height === null ? undefined : { height: glide.height }}>
        <div ref={glide.inner} className="p-[28px] max-md:p-[22px] lg:[@media(max-height:860px)]:p-[24px]">
          {/* Chrome has still to ask about local-network access: the card's first action (owner-approved 2026-12-14). */}
          {props.computer && <AllowAccess computer waiting={layout === 'pending'} />}
          <CardContent {...props} />
        </div>
      </div>
    </section>
  );
}
