/**
 * The floating card of the pages outside the workspace shell: the first screen's sign-in, and what
 * every other such page has to say (SignedOutPage).
 *
 * The glass is a layer behind the content, not the content's own box: a backdrop filter makes its
 * element the containing block of every fixed descendant, and a dialog opened from inside the card
 * would open inside the card.
 */
import type { ReactNode, Ref } from 'react';
import '@/styles/first-screen-card.css';

export interface ScreenCardProps {
  /** What the section is called. */
  label: string;
  /** Its width from md; a phone's card is as wide as the page. */
  width: string;
  testId: string;
  state: string | undefined;
  /** The height the card glides to, or null for its content's own (use-glide-height.ts). */
  height: number | null;
  innerRef: Ref<HTMLDivElement> | undefined;
  children: ReactNode;
}

/** The sign-in card's width. */
export const CARD_WIDTH: string = 'md:w-[420px]';
/** The card's title, the size of the sign-in form's own. */
export const CARD_TITLE: string = 'text-[22px] font-bold leading-[28px] tracking-[-0.01em] text-foreground';

export function ScreenCard({ label, width, testId, state, height, innerRef, children }: ScreenCardProps): JSX.Element {
  return (
    <section aria-label={label} className={`relative w-full md:shrink-0 ${width}`} data-testid={testId} data-card={state}>
      <div data-surface="float" aria-hidden="true" className="absolute inset-0 rounded-[16px] border border-border bg-card shadow-[0_22px_56px_-14px_rgb(0_0_0/0.55)]" />
      <div className="sign-in-glide relative overflow-hidden" style={height === null ? undefined : { height }}>
        <div ref={innerRef} className="p-[28px] max-md:p-[22px] lg:[@media(max-height:860px)]:p-[24px]">
          {children}
        </div>
      </div>
    </section>
  );
}
