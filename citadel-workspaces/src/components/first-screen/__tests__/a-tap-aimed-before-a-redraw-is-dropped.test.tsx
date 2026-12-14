/**
 * When the first screen redraws (the device's accounts arrived after it drew a new device's
 * greeting), a pointer tap within REDRAW_TAP_GUARD_MS was aimed at the old layout and is dropped:
 * it would otherwise land on an account card where "Create an account" had been. A key press is
 * aimed at the focused control and is not. See first-screen-settle.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { REDRAW_TAP_GUARD_MS } from '../first-screen-settle';
import { accountsOf, drawFirstScreen, handlers, MARA, type ScreenHandlers } from './first-screen-fixture';
import type { FirstScreenAccounts } from '../use-first-screen-accounts';

let now: number = 10_000;
const CARD: string = `saved-account-${MARA.username}`;

/** A new device's greeting, redrawn as "Welcome back" with one card; the clock is at the redraw. */
async function redrawn(on: ScreenHandlers): Promise<HTMLElement> {
  const redraw: (next: FirstScreenAccounts) => void = drawFirstScreen(accountsOf([], true), on);
  redraw(accountsOf([MARA], true));
  return screen.findByTestId(CARD);
}

beforeEach((): void => {
  now = 10_000;
  vi.spyOn(performance, 'now').mockImplementation((): number => now);
});
afterEach((): void => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a tap that lands just after the first screen redraws', () => {
  it('is dropped inside the guard', async () => {
    const on: ScreenHandlers = handlers();
    const card: HTMLElement = await redrawn(on);
    now += REDRAW_TAP_GUARD_MS - 1;
    fireEvent.click(card, { detail: 1 });
    expect(on.onSignInAs).not.toHaveBeenCalled();
  });

  it('goes through once the guard has passed', async () => {
    const on: ScreenHandlers = handlers();
    const card: HTMLElement = await redrawn(on);
    now += REDRAW_TAP_GUARD_MS;
    fireEvent.click(card, { detail: 1 });
    expect(on.onSignInAs).toHaveBeenCalledWith(MARA.username, MARA.server);
  });

  it('is not dropped when it comes from the keyboard', async () => {
    const on: ScreenHandlers = handlers();
    const card: HTMLElement = await redrawn(on);
    fireEvent.click(card, { detail: 0 });
    expect(on.onSignInAs).toHaveBeenCalledTimes(1);
  });

  it('is not dropped after the placeholder gives way, which had nothing to tap', async () => {
    // Integration run 49127185637: a claim and a sign-in pressed as their buttons appeared were dropped.
    const on: ScreenHandlers = handlers();
    const redraw: (next: FirstScreenAccounts) => void = drawFirstScreen(accountsOf([], false), on);
    redraw(accountsOf([MARA], true));
    fireEvent.click(await screen.findByTestId(CARD), { detail: 1 });
    expect(on.onSignInAs).toHaveBeenCalledWith(MARA.username, MARA.server);
  });

  it('is never dropped on a screen that has not redrawn (control)', () => {
    const on: ScreenHandlers = handlers();
    drawFirstScreen(accountsOf([], true), on);
    fireEvent.click(screen.getByTestId('create-account-button'), { detail: 1 });
    expect(on.onCreateAccount).toHaveBeenCalledTimes(1);
  });
});
