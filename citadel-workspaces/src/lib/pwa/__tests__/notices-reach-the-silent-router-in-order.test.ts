/**
 * A deploy raises two notices at once in a tab no worker controls: `stale` (markStale), then
 * `deployed` (respondToDeploy). The banner keeps the first ("This tab is out of date"), as raise()
 * always did. Routed through the silent updater, whose code is loaded on demand, each notice used to
 * wait on an import of its own, and nothing orders two imports: in Chromium the second one won, and
 * a signed-in tab was told "Update available" instead (check-pwa-update-while-installing.mjs, first
 * visit). Here the loader resolves its calls in reverse, as that browser did.
 *
 * TEST FAKES: `load` stands for the dynamic import of silent-update-page.ts; its router records.
 */
import { describe, expect, it } from 'vitest';
import { lazyDeployNoticeRouter, type DeployNotice, type DeployNoticeRouter } from '../deploy-notice';

const settle = (): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 0); });
const notice = (reason: DeployNotice['reason']): DeployNotice => ({ reason, accept: (): void => undefined });

interface Loader {
  load: () => Promise<{ routeSilently: DeployNoticeRouter }>;
  calls: () => number;
  release: () => void;
}

/** Each call's import settles only when released, and they are released last call first. */
function reversingLoader(routed: DeployNotice['reason'][], fail: boolean = false): Loader {
  const pending: Array<() => void> = [];
  const module: { routeSilently: DeployNoticeRouter } = { routeSilently: (n: DeployNotice): void => { routed.push(n.reason); } };
  return {
    load: (): Promise<{ routeSilently: DeployNoticeRouter }> => new Promise((resolve: (m: { routeSilently: DeployNoticeRouter }) => void, reject: (e: Error) => void): void => {
      pending.push((): void => { if (fail) reject(new Error('chunk gone')); else resolve(module); });
    }),
    calls: (): number => pending.length,
    release: (): void => { for (const go of pending.reverse()) go(); },
  };
}

describe('deploy notices reach the silent router in the order they were raised', () => {
  it('routes stale before deployed however the loads settle', async () => {
    const routed: DeployNotice['reason'][] = [];
    const loader: Loader = reversingLoader(routed);
    const route: DeployNoticeRouter = lazyDeployNoticeRouter(loader.load);
    const shown: DeployNotice['reason'][] = [];
    route(notice('stale'), (n: DeployNotice): void => { shown.push(n.reason); });
    route(notice('deployed'), (n: DeployNotice): void => { shown.push(n.reason); });
    loader.release();
    await settle();
    expect(routed).toEqual(['stale', 'deployed']);
    expect(shown).toEqual([]);
  });

  it('loads the silent updater once', () => {
    const loader: Loader = reversingLoader([]);
    const route: DeployNoticeRouter = lazyDeployNoticeRouter(loader.load);
    route(notice('stale'), (): void => undefined);
    route(notice('deployed'), (): void => undefined);
    expect(loader.calls()).toBe(1);
  });

  it('shows every notice, in order, when the updater cannot be loaded', async () => {
    const loader: Loader = reversingLoader([], true);
    const route: DeployNoticeRouter = lazyDeployNoticeRouter(loader.load);
    const shown: DeployNotice['reason'][] = [];
    route(notice('stale'), (n: DeployNotice): void => { shown.push(n.reason); });
    route(notice('deployed'), (n: DeployNotice): void => { shown.push(n.reason); });
    loader.release();
    await settle();
    expect(shown).toEqual(['stale', 'deployed']);
  });
});
