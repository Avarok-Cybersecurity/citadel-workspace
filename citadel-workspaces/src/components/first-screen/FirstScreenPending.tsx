/**
 * The first screen while the device's accounts are still being read: the new-device greeting's
 * footprint, drawn invisible, and nothing to tap. Neither "Welcome back" nor the greeting, because
 * either could be wrong for another moment; and no buttons, because whichever layout follows puts
 * them somewhere else. See first-screen-settle.ts.
 */

/** A new device's headline and line under it: drawn on the first screen, and held invisible by the placeholder. */
export function NewDeviceGreeting(): JSX.Element {
  return (
    <>
      <h1 className="text-[32px] font-bold leading-[1.08] tracking-tight text-foreground md:text-[40px]">
        Your team&apos;s work, <span className="text-primary-accent">encrypted</span> for what comes next
      </h1>
      <p className="text-[15px] text-muted-foreground">Spaces, chat, calls, files and documents in one place, protected with post-quantum cryptography.</p>
    </>
  );
}

/** The two buttons' row: 44px tall, as the buttons are. */
const BUTTON_ROW_PLACE: string = 'h-[44px]';

export function FirstScreenPending(): JSX.Element {
  return (
    <div role="status" aria-busy="true" data-testid="first-screen-pending" className="flex w-full flex-col items-center gap-[16px]">
      <span className="sr-only">Looking for the accounts on this device</span>
      <div aria-hidden="true" className="invisible flex w-full flex-col items-center gap-[16px]">
        <NewDeviceGreeting />
        <div className={BUTTON_ROW_PLACE} />
      </div>
    </div>
  );
}
