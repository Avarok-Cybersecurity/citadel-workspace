/**
 * The sign-in form over the app, for a sign-in that opens from somewhere other than the first
 * screen: an account another window holds, or one the agent signed out (TakeoverSignIn). The
 * first screen draws the form in its card instead (owner decision, 2026-12-14); here there is no
 * card to hold it, so it is the dialog it always was, with the card's look.
 *
 * Mounted only while the form itself shows: its steps off the form (SignInAside, SecuritySettings)
 * are dialogs of their own, and two live traps would answer one Escape twice.
 */
import type { ReactNode } from 'react';
import { useDialogOverlay } from '@/hooks/use-dialog-overlay';

/** How a host frames the form. With none, the host's own layout is the frame (the first screen's card). */
export type SignInFrame = (props: { onCancel: (() => void) | undefined; children: ReactNode }) => JSX.Element;

export const SignInDialog: SignInFrame = ({ onCancel, children }) => {
  const { ref, dialogProps } = useDialogOverlay({ label: 'Sign in', onDismiss: onCancel });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-[16px] backdrop-blur-sm" ref={ref} {...dialogProps}>
      <div data-surface="float" className="max-h-full w-full max-w-[420px] overflow-y-auto rounded-[16px] border border-border bg-card p-[28px] shadow-[0_22px_56px_-14px_rgb(0_0_0/0.55)] max-md:p-[22px]">
        {children}
      </div>
    </div>
  );
};
