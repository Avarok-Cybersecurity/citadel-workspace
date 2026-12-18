/**
 * Who is signed in, for the update checks. A deploy is taken without asking where nobody is signed in
 * in the browser (src/lib/pwa/silent-update.ts) and offered as the banner otherwise, so a check that
 * means to see the banner needs somebody signed in -- and a check served from a static dist/ has no
 * agent to sign in through.
 *
 * So the session is one the app restores by itself: the selected-user record a sign-in writes for its
 * tab (src/lib/tab-context.ts), which that tab announces to the others as the session it holds once it
 * joins them (multi-instance/instance-channel.ts `broadcastCid`). It is written for a SECOND tab, which
 * is then opened: the page under test learns of it as any tab learns of another's sign-in, and needs no
 * reload of its own, so a first visit stays one.
 */

/** src/lib/storage-migrations.ts DB_NAME; the store is tab-context.ts's. */
const DB_NAME = 'citadel-workspace';
const TAB_STORE = 'tabContext';
/** src/lib/multi-instance/channel-types.ts CHANNEL_NAME. */
const CHANNEL = 'citadel-instance-channel';
/** src/lib/tab-context.ts TAB_ID_KEY; its records are keyed `${TAB_PREFIX}${tabId}-${key}` (getTabSpecificKey). */
const TAB_ID_KEY = 'citadel-tab-id';
const TAB_PREFIX = 'tab-';
const SIGNED_IN_TAB = 'tab-update-check-signed-in';
const SIGNED_IN_CID = '7';

/**
 * Open a second tab of `page`'s app with someone signed in, and resolve once `page` has heard that
 * tab announce the session. `page` must already have loaded the app (its database exists).
 * Returns the second tab, so the caller can close it.
 */
export async function signInAnotherTab(page, timeoutMs) {
  const seeded = await page.evaluate(async ([db, store, prefix, tab, cid, ms]) => {
    const until = Date.now() + ms;
    // Opened only once the app has made it: opening a missing database creates an empty one.
    while (!(await indexedDB.databases()).some((d) => d.name === db)) {
      if (Date.now() > until) return false;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    const open = indexedDB.open(db);
    const handle = await new Promise((ok, no) => { open.onsuccess = () => ok(open.result); open.onerror = () => no(open.error); });
    try {
      if (!handle.objectStoreNames.contains(store)) return false;
      await new Promise((ok, no) => {
        const tx = handle.transaction(store, 'readwrite');
        tx.objectStore(store).put(
          { selectedUsername: 'update-check', selectedServerAddress: 'update-check.invalid:1', selectedCid: BigInt(cid) },
          `${prefix}${tab}-selected-user`,
        );
        tx.oncomplete = () => ok();
        tx.onerror = () => no(tx.error);
      });
      return true;
    } finally {
      handle.close();
    }
  }, [DB_NAME, TAB_STORE, TAB_PREFIX, SIGNED_IN_TAB, SIGNED_IN_CID, timeoutMs]);
  if (!seeded) throw new Error(`the app never made its ${DB_NAME}.${TAB_STORE} store, so no tab could be signed in`);

  // Listening before the other tab exists, on the channel the page's own tabs share.
  await page.evaluate(([channel, cid]) => {
    window.__updateCheckHeardSignIn = new Promise((ok) => {
      const bc = new BroadcastChannel(channel);
      bc.onmessage = (e) => {
        if (e.data?.type === 'cid-update' && e.data.payload?.cid === cid) { bc.close(); ok(true); }
      };
    });
  }, [CHANNEL, SIGNED_IN_CID]);

  const other = await page.context().newPage();
  await other.addInitScript(([key, id]) => {
    if (sessionStorage.getItem(key) === null) sessionStorage.setItem(key, id);
  }, [TAB_ID_KEY, SIGNED_IN_TAB]);
  await other.goto(new URL('/', page.url()).href, { waitUntil: 'domcontentloaded' });
  const heard = await page.evaluate(
    (ms) => Promise.race([window.__updateCheckHeardSignIn, new Promise((ok) => setTimeout(() => ok(false), ms))]),
    timeoutMs,
  );
  if (!heard) throw new Error('the signed-in tab never announced its session, so the page under test would count as signed out');
  return other;
}

/**
 * Counts every time the deploy banner (DeployBanner.tsx, data-testid="deploy-banner") enters `page`'s
 * document, across reloads: an update taken silently must never have shown it, even for a moment.
 * Call before the first navigation.
 */
export async function countDeployBanners(page) {
  let seen = 0;
  await page.exposeBinding('__updateCheckSawBanner', () => { seen += 1; });
  await page.addInitScript(() => {
    let shown = false;
    const look = () => {
      const now = document.querySelector('[data-testid="deploy-banner"]') !== null;
      if (now && !shown) window.__updateCheckSawBanner();
      shown = now;
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
  });
  return () => seen;
}
