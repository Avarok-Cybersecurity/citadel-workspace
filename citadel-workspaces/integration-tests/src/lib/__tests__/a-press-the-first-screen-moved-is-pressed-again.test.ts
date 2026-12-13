/**
 * "Create an account" is pressed until the wizard opens, not once on trust.
 *
 * Run 49060806154 (office-chat, batch 4/4): the third tab's press was aimed at the new-device
 * greeting's button and landed after the first screen had redrawn as "Welcome back", on an
 * account card. One unchecked press, no wizard, no Register at the agent, and a failure reported
 * 75s later as a workspace that never loaded. See open-registration.ts.
 *
 * The page is a double (doubles/redrawing-first-screen.ts) because Playwright's Page cannot exist
 * under vitest; what is under test is the real openRegistrationWizard.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPEN_ATTEMPTS, openRegistrationWizard, type WizardOpening } from '../open-registration.js';
import { redrawingFirstScreen, type FirstScreenScript } from './doubles/redrawing-first-screen.js';

/** A screen that settled before anyone pressed anything, and a button that works. */
const SETTLED: FirstScreenScript = { redrawAtMs: 0, landingMs: 30, wizardMs: 200, hasButton: true, buttonWorks: true };

/** Run `work` on the fake clock for `ms`, and say what it answered. */
async function within(ms: number, work: Promise<WizardOpening>): Promise<WizardOpening> {
  let answer: WizardOpening | null = null;
  void work.then((value: WizardOpening) => { answer = value; });
  await vi.advanceTimersByTimeAsync(ms);
  if (answer === null) throw new Error(`still running after ${ms}ms`);
  return answer;
}

describe('opening the registration wizard from a first screen that may still redraw', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('presses again when the screen redrew between aiming the press and its landing', async () => {
    // Aimed at 0ms on the greeting, the accounts arrive at 10ms, the press lands at 30ms.
    const screen = redrawingFirstScreen({ ...SETTLED, redrawAtMs: 10 });
    expect(await within(30_000, openRegistrationWizard(screen.page))).toBe('opened');
    expect(screen.presses()).toBe(2);
  });

  it('presses once on a screen that has already settled', async () => {
    const screen = redrawingFirstScreen(SETTLED);
    expect(await within(30_000, openRegistrationWizard(screen.page))).toBe('opened');
    expect(screen.presses()).toBe(1);
  });

  it('gives up after a bounded number of presses when the button opens nothing', async () => {
    const screen = redrawingFirstScreen({ ...SETTLED, buttonWorks: false });
    expect(await within(60_000, openRegistrationWizard(screen.page))).toBe('did-not-open');
    expect(screen.presses()).toBe(OPEN_ATTEMPTS);
  });

  it('presses nothing on a page with no "Create an account"', async () => {
    const screen = redrawingFirstScreen({ ...SETTLED, hasButton: false });
    expect(await within(30_000, openRegistrationWizard(screen.page))).toBe('no-button');
    expect(screen.presses()).toBe(0);
  });
});
