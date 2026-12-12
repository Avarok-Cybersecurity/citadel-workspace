/**
 * The first screen's list of accounts: as tall as two and a half cards on a phone, three and a half
 * from md, and it scrolls inside itself past that.
 *
 * Unbounded, every account pushed the screen's own actions down by a card. At 375x667 the fourth
 * account put "Manage accounts" below the fold, and the seventh "Use another account" too: the more
 * accounts a device had, the further away the control for managing them. The half card is the cut that
 * says the list goes on. 4px of padding (taken back by the margin) leaves a focused card's ring unclipped.
 */
export const ACCOUNT_LIST: string =
  'flex flex-col gap-[14px] -m-[4px] p-[4px] overflow-y-auto overscroll-contain ' +
  'max-h-[calc(2.5*68px+2*14px+8px)] md:max-h-[calc(3.5*64px+3*14px+8px)]';
