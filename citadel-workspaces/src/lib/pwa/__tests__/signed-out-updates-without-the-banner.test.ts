/**
 * With nobody signed in in this browser, a newer build is taken without the deploy banner; with
 * someone signed in, the banner is as before; and a page being typed into is not reloaded until it
 * is quiet (owner, 2026-12-17). Driven through the real deploy-notice store and router, with the
 * silent updater's edges faked: the session reading, the page's quiet and the reload.
 *
 * TEST FAKES: `signedOut`, `busy` and `whenMaybeQuiet` stand for the tabs, the agent and the DOM
 * (silent-update-page.ts, whose own parts have their tests); `apply` records instead of reloading.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { clearDeployNoticeForTests, getDeployNotice, offerDeployNotice, routeDeployNotices, type DeployNotice } from '../deploy-notice';
import { createSilentUpdater } from '../silent-update';

interface Page {
  signedOut: boolean | 'cannot-tell';
  busy: boolean;
  /** This tab already reloaded itself out of this very build, and it is still the one running. */
  tried: boolean;
  applied: DeployNotice[];
  /** What downloading the newer build comes to; a test holds it to do things meanwhile. */
  install: Promise<boolean>;
  /** Says the last applied update could not be installed, as the edge does. */
  fail: (() => void) | null;
  /** What the page's quiet watch would run, while one is armed. */
  quiet: (() => void) | null;
}

function page(signedOut: Page['signedOut'], busy: boolean): Page {
  const p: Page = { signedOut, busy, tried: false, applied: [], install: Promise.resolve(true), fail: null, quiet: null };
  const route: (notice: DeployNotice) => void = createSilentUpdater({
    signedOut: async (): Promise<boolean> => {
      if (p.signedOut === 'cannot-tell') throw new Error('the agent did not answer');
      return p.signedOut;
    },
    busy: (): boolean => p.busy,
    alreadyTried: (): boolean => p.tried,
    whenMaybeQuiet: (run: () => void): (() => void) => { p.quiet = run; return (): void => { p.quiet = null; }; },
    install: (): Promise<boolean> => p.install,
    show: (notice: DeployNotice): void => { routedShow?.(notice); },
    apply: (notice: DeployNotice, failed: () => void): void => { p.applied.push(notice); p.fail = failed; },
  });
  let routedShow: ((notice: DeployNotice) => void) | null = null;
  routeDeployNotices((notice: DeployNotice, show: (n: DeployNotice) => void): void => { routedShow = show; route(notice); });
  return p;
}

const settle = (): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 0); });
const stale: DeployNotice = { reason: 'stale', accept: (): void => undefined };

afterEach((): void => {
  routeDeployNotices(null);
  clearDeployNoticeForTests();
});

describe('a newer build', () => {
  it('signed out: is applied with no banner', async () => {
    const p: Page = page(true, false);
    offerDeployNotice(stale);
    await settle();
    expect(p.applied).toEqual([stale]);
    expect(getDeployNotice()).toBeNull();
  });

  it('signed out, and the last reload came back to this same build: is asked, not reloaded again', async () => {
    const p: Page = page(true, false);
    p.tried = true;
    offerDeployNotice(stale);
    await settle();
    expect(p.applied).toEqual([]);
    expect(getDeployNotice()?.reason).toBe('stale');
  });

  it('signed out, and the install fails: becomes the banner instead of ending unseen', async () => {
    const p: Page = page(true, false);
    offerDeployNotice(stale);
    await settle();
    expect(getDeployNotice()).toBeNull();
    p.fail?.();
    expect(getDeployNotice()?.reason).toBe('stale');
    // And later notices are shown too, rather than dropped as already applied.
    clearDeployNoticeForTests();
    offerDeployNotice({ reason: 'waiting', accept: (): void => undefined });
    await settle();
    expect(getDeployNotice()?.reason).toBe('waiting');
    expect(p.applied).toEqual([stale]);
  });

  it('someone signing in while it downloads gets the banner, not a reload', async () => {
    const p: Page = page(true, false);
    let downloaded: (ok: boolean) => void = (): void => undefined;
    p.install = new Promise<boolean>((resolve: (ok: boolean) => void): void => { downloaded = resolve; });
    offerDeployNotice(stale);
    await settle();
    expect(p.applied, 'nothing is applied before it is here').toEqual([]);
    p.signedOut = false;
    downloaded(true);
    await settle();
    expect(p.applied).toEqual([]);
    expect(getDeployNotice()?.reason).toBe('stale');
  });

  it('that cannot be downloaded is the banner', async () => {
    const p: Page = page(true, false);
    p.install = Promise.resolve(false);
    offerDeployNotice(stale);
    await settle();
    expect(p.applied).toEqual([]);
    expect(getDeployNotice()?.reason).toBe('stale');
  });

  it('signed in: is the banner, and nothing is applied', async () => {
    const p: Page = page(false, false);
    offerDeployNotice(stale);
    await settle();
    expect(getDeployNotice()?.reason).toBe('stale');
    expect(p.applied).toEqual([]);
  });

  it('when it cannot be told who is signed in: is the banner', async () => {
    const p: Page = page('cannot-tell', false);
    offerDeployNotice(stale);
    await settle();
    expect(getDeployNotice()?.reason).toBe('stale');
    expect(p.applied).toEqual([]);
  });

  it('signed out while a field is being typed in: waits, with no banner, then applies once quiet', async () => {
    const p: Page = page(true, true);
    offerDeployNotice(stale);
    await settle();
    expect(p.applied).toEqual([]);
    expect(getDeployNotice()).toBeNull();
    expect(p.quiet).not.toBeNull();
    p.quiet?.();
    await settle();
    expect(p.applied, 'still typing: still waiting').toEqual([]);
    p.busy = false;
    p.quiet?.();
    await settle();
    expect(p.applied).toEqual([stale]);
    expect(p.quiet, 'the watch stops once applied').toBeNull();
  });

  it('someone signing in while it waits gets the banner instead', async () => {
    const p: Page = page(true, true);
    offerDeployNotice(stale);
    await settle();
    p.signedOut = false;
    p.busy = false;
    p.quiet?.();
    await settle();
    expect(p.applied).toEqual([]);
    expect(getDeployNotice()?.reason).toBe('stale');
  });

  it('is applied once, however many notices name it', async () => {
    const p: Page = page(true, false);
    offerDeployNotice({ reason: 'deployed', accept: (): void => undefined });
    offerDeployNotice(stale);
    await settle();
    offerDeployNotice(stale);
    await settle();
    expect(p.applied).toHaveLength(1);
  });
});
