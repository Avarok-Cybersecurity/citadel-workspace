/**
 * A first screen that draws a new device's greeting and redraws as "Welcome back" at
 * `redrawAtMs`, moving its buttons. A press is aimed when click() is called and lands
 * `landingMs` later; if the screen redrew in between, it lands on whatever is now under
 * that spot (an account card) and opens nothing. Playwright's Page cannot exist under
 * vitest; this fakes only the locator calls open-registration.ts makes, on the fake clock.
 */
import type { Page } from 'playwright';

const POLL_MS = 50;

export interface FirstScreenScript {
  /** When the accounts arrive and the layout changes; Infinity for a screen that never redraws. */
  readonly redrawAtMs: number;
  /** Between aiming a press and its landing. */
  readonly landingMs: number;
  /** From a press that lands on the button to the wizard's first step on screen. */
  readonly wizardMs: number;
  /** False for a page with no "Create an account" at all. */
  readonly hasButton: boolean;
  /** False for a button whose press never opens the wizard, wherever it lands. */
  readonly buttonWorks: boolean;
}

export interface RedrawingFirstScreen {
  readonly page: Page;
  /** How many presses were made, landed or not. */
  presses(): number;
}

interface FakeLocator {
  waitFor(opts: { state?: 'visible' | 'hidden'; timeout: number }): Promise<void>;
  click(opts?: { force?: boolean }): Promise<void>;
  getAttribute(name: string, opts?: { timeout?: number }): Promise<string | null>;
}

const later = (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function redrawingFirstScreen(script: FirstScreenScript): RedrawingFirstScreen {
  const start: number = Date.now();
  const returning = (): boolean => Date.now() - start >= script.redrawAtMs;
  const state = { presses: 0, wizardAt: Number.POSITIVE_INFINITY };
  const wizardOpen = (): boolean => Date.now() >= state.wizardAt;

  const visible = (id: string): boolean => {
    if (id === 'create-account-button') return script.hasButton && !wizardOpen();
    if (id === 'server-address-input') return wizardOpen();
    if (id === 'first-screen') return true;
    return false;
  };

  const make = (id: string): FakeLocator => ({
    waitFor: ({ state: want = 'visible', timeout }) =>
      new Promise<void>((resolve, reject) => {
        const until: number = Date.now() + timeout;
        const poll = (): void => {
          if (visible(id) === (want === 'visible')) resolve();
          else if (Date.now() >= until) reject(new Error(`timeout ${timeout}ms waiting for ${id} ${want}`));
          else setTimeout(poll, POLL_MS);
        };
        poll();
      }),
    click: async () => {
      if (!visible(id)) throw new Error(`clicked ${id}, which is not on the page`);
      state.presses += 1;
      const aimedAtReturning: boolean = returning();
      await later(script.landingMs);
      const landedOnButton: boolean = returning() === aimedAtReturning;
      if (id === 'create-account-button' && landedOnButton && script.buttonWorks) {
        state.wizardAt = Math.min(state.wizardAt, Date.now() + script.wizardMs);
      }
    },
    getAttribute: async (name: string) => (id === 'first-screen' && name === 'data-returning' ? String(returning()) : null),
  });

  const page = { getByTestId: (id: string): FakeLocator => make(id) } as unknown as Page;
  return { page, presses: (): number => state.presses };
}
