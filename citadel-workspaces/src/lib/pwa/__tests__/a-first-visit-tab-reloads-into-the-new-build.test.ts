/**
 * On a first visit the service worker is installed but does not control the page yet. Reload was
 * plain there, on the reasoning that such a page loads from the network: but that next load IS
 * controlled, by the old worker, which serves the old build again. A tab that comes back on a
 * superseded build may not start an agent (tab-staleness.ts), so somebody signed in on the
 * in-page agent sat on "Opening your workspace…" until they pressed Reload a second time.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { watchDeployedVersion } from '../watch-deployed-version';
import { clearDeployNoticeForTests, getDeployNotice } from '../deploy-notice';
import { fakeContainer, type FakeContainer } from './fake-worker-container';

describe('a deploy seen by a tab its worker does not control yet', () => {
  let f: FakeContainer;
  let stop: () => void = (): void => undefined;

  beforeEach(() => {
    clearDeployNoticeForTests();
    f = fakeContainer();
    // Mocked, and why: jsdom has neither a service worker nor a server to ask for /version.json.
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true, value: Object.assign(f.container, { controller: null }),
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ entry: '/assets/index-bbbb2222.js' })));
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('waits for the new worker to install and hands over to it, rather than reloading under the old one', async () => {
    f.deployNewBuild();
    stop = watchDeployedVersion(`${window.location.origin}/assets/index-aaaa1111.js`);
    await vi.waitFor(() => expect(getDeployNotice()?.reason).toBe('deployed'));

    getDeployNotice()?.accept();
    await vi.waitFor(() => expect(f.registration.installing).not.toBeNull());
    expect(f.log).toEqual(['update']);

    f.finishInstall();
    await vi.waitFor(() => expect(f.log).toEqual(['update', 'skip-waiting', 'controllerchange']));
  });
});
