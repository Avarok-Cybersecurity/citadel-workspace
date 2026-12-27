/**
 * Stops a page's old service worker as Chromium does on its own. A request made in the instant the
 * old worker stops for the new one starts it again, and the hand-over then waits until it has been
 * idle for 30 s. With DevTools attached to a worker, as Playwright always is, that never comes
 * (measured: 30.3 s to take over without it, never with it), so it is done from here.
 */
const IDLE_MS = 30_000;

export async function idleOldWorkers(context, page) {
  const cdp = await context.newCDPSession(page);
  const serving = new Set();
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const { versionId, status } of versions) {
      if (status === 'activated') serving.add(versionId);
      if (status === 'redundant') serving.delete(versionId);
      if (status !== 'installed') continue;
      const old = [...serving];
      setTimeout(() => {
        for (const id of old) if (serving.has(id)) cdp.send('ServiceWorker.stopWorker', { versionId: id }).catch(() => undefined); // The page may be gone.
      }, IDLE_MS).unref();
    }
  });
  await cdp.send('ServiceWorker.enable');
}
