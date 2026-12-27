/**
 * The stack is ready once the page's modules have been served once, not once its ports answer.
 *
 * Vite answers with the app shell before it has bundled a single dependency, so the first spec to open
 * the page paid for all of it inside the 60s that measure the app (job 160343983502: test:new-features,
 * the one spec that restarts nothing first). The visit is a double, because Playwright cannot run under
 * vitest; what is under test is the real warmUp.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { WARM_UP_WITHIN_MS, warmUp, type PageVisit } from '../page-warm-up.js';

interface Double extends PageVisit { modulesServed: Mock; close: Mock }

function visit(modulesServed: () => Promise<number>): Double {
  return { modulesServed: vi.fn(modulesServed), close: vi.fn(async (): Promise<void> => undefined) };
}

let said: string[];
beforeEach(() => {
  said = [];
  vi.spyOn(console, 'log').mockImplementation((line: string): void => { said.push(line); });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('warming the page up', () => {
  it('waits for the modules, says how long it took, and leaves nothing open', async () => {
    const page: Double = visit(async () => 1654);
    await warmUp(async () => page);
    expect(page.modulesServed).toHaveBeenCalledWith(WARM_UP_WITHIN_MS);
    expect(said.join('\n')).toMatch(/1654 requests/);
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it('fails in its own words, not as an app that never drew, and still closes the page', async () => {
    const cause: Error = new Error('Timeout 240000ms exceeded.');
    const page: Double = visit(async () => { throw cause; });
    const failure: unknown = await warmUp(async () => page).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(/UI server did not finish serving the page's modules within 240s/);
    expect((failure as Error).cause).toBe(cause);
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it('has a bound of its own, well over the 60s that measure the app', () => {
    expect(WARM_UP_WITHIN_MS).toBeGreaterThanOrEqual(2 * 60_000);
  });
});
