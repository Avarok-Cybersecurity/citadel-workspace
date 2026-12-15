/**
 * The markup the card's "Allow access to Citadel Agent" block is built from, shared by the block
 * (AllowAccessBlock, loaded only where Chrome has still to ask) and its shape (AllowAccessShape),
 * which holds its place while the card waits: one markup, so the shape is the block's size.
 */
import { Info } from 'lucide-react';
import { INERT, Word } from '@/components/first-screen/SignInCardParts';
import { ALLOW_ACCESS_COPY } from './allow-access-copy';
import '@/styles/allow-access.css';

export const ALLOW_ACCESS_FRAME: string = 'allow-access mb-[20px] flex flex-col gap-[10px] rounded-[12px] border p-[16px]';
export const ALLOW_ACCESS_BUTTON: string = 'allow-access-button relative flex h-[44px] w-full items-center justify-center gap-[8px] rounded-[10px] text-[14px] font-semibold';
export const ALLOW_ACCESS_HELP: string = 'm-0 flex gap-[8px] text-[13px] leading-[19px] text-muted-foreground';

/** The line under the idle action: Chrome asks next. */
export function AllowAccessNext(): JSX.Element {
  return <p className={ALLOW_ACCESS_HELP}><Info className="mt-[2px] h-[14px] w-[14px] shrink-0" aria-hidden="true" /><span><Word>{ALLOW_ACCESS_COPY.next}</Word></span></p>;
}

/**
 * The idle block as a shape, with nothing to press: while the card waits on a computer whose Chrome
 * has still to ask, the block is coming, and drawing it only then moved the whole card down by its
 * height (a layout shift of 0.13 on a narrow window).
 */
export function AllowAccessShape(): JSX.Element {
  return (
    <div {...INERT} aria-hidden="true" data-sign-in-mask="still" data-testid="allow-access-shape" className={ALLOW_ACCESS_FRAME}>
      <div className={`${ALLOW_ACCESS_BUTTON} sign-in-box bg-primary`} />
      <AllowAccessNext />
    </div>
  );
}
