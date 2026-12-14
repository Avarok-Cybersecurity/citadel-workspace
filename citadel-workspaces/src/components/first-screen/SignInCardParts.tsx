/**
 * The pieces the first screen's card is built from, shared by the sign-in form (Login.tsx) and its
 * silhouette (SignInSilhouette.tsx): one markup, so the silhouette cannot drift from the form it
 * stands in for. A word sits in a `sign-in-word` span and a field or button is a `sign-in-box`;
 * under `data-sign-in-mask` (first-screen-card.css) both are drawn as shapes with their text hidden.
 * Sizes in px: the root is 14px (rem-sizes-shrink-at-14px-root).
 */
import type { ReactNode } from 'react';
import '@/styles/first-screen-card.css';

/** The card's own words under its title, unless the way in has something to explain. */
export const SIGN_IN_SUBTITLE: string = 'Use your Citadel account.';

/** A field's label line: 12px, semibold, muted. */
export const SIGN_IN_LABEL: string = 'flex items-center justify-between gap-[8px] text-[12px] font-semibold leading-[16px] text-muted-foreground';
/** A field's box: 44px tall, 10px corners. */
export const SIGN_IN_INPUT: string = 'sign-in-box h-[44px] rounded-[10px] border-border bg-input pl-[40px] text-[16px] text-foreground placeholder:text-muted-foreground';
/** The card's one filled button. */
export const SIGN_IN_PRIMARY: string = 'sign-in-box h-[44px] w-full gap-[8px] rounded-[10px] text-[14px] font-semibold';
/** A quiet action in the card's words: 24px tall with a pointer, 44px with a finger (`tap-target`, index.css) or on a phone's width. */
export const SIGN_IN_LINK: string = 'tap-target inline-flex items-center font-semibold text-primary-accent underline-offset-4 hover:underline max-md:min-h-[44px]';

export function Word({ children }: { children: ReactNode }): JSX.Element {
  return <span className="sign-in-word">{children}</span>;
}

/** "Sign in" and the line under it; `back` stands before them where there is somewhere to go back to. */
export function SignInTitle({ notice, back }: { notice: string | undefined; back?: ReactNode }): JSX.Element {
  return (
    <div className="flex items-start gap-[8px]">
      {back}
      <div className="min-w-0">
        <h2 className="text-[22px] font-bold leading-[28px] tracking-[-0.01em] text-foreground"><Word>Sign in</Word></h2>
        <p className="mt-[4px] text-[14px] leading-[20px] text-muted-foreground" data-testid={notice === undefined ? undefined : 'login-notice'}>
          <Word>{notice ?? SIGN_IN_SUBTITLE}</Word>
        </p>
      </div>
    </div>
  );
}

/** The row under the button: "Sign in with another device", or, while the card waits, its one line. */
export function SignInSlot({ children }: { children: ReactNode }): JSX.Element {
  return <div className="-mt-[12px] flex min-h-[44px] items-center justify-center gap-[10px] text-[14px] max-md:-mt-[10px]">{children}</div>;
}

/** The rule above the card's last line. */
export function CardRule(): JSX.Element {
  return <div className="h-px shrink-0 bg-border" aria-hidden="true" />;
}

/** The card's last line: a question and "Create an account"; its shape alone (no control) where `onCreateAccount` is null. */
export function CreateAccountLine({ question, onCreateAccount }: { question: string; onCreateAccount: (() => void) | null }): JSX.Element {
  return (
    <p className="m-0 flex flex-wrap items-center justify-center gap-x-[6px] text-[14px] leading-[20px] text-muted-foreground">
      <Word>{question}</Word>
      {onCreateAccount === null ? <span className={SIGN_IN_LINK}><Word>Create an account</Word></span> : (
        <button type="button" onClick={onCreateAccount} data-testid="create-account-button" className={SIGN_IN_LINK}>
          <Word>Create an account</Word>
        </button>
      )}
    </p>
  );
}

/** React 18 passes `inert` through as an attribute: nothing inside takes focus or a press. */
export const INERT: Record<string, string> = { inert: '' };
