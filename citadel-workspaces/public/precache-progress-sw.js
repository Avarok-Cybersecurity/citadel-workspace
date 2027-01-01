/**
 * The precache download, several files at once and counted for the update banner
 * (src/lib/pwa/update-progress.ts): imported by the generated worker (vite.config.ts, workbox
 * `importScripts`), so it is a classic script, and it runs before Workbox's own install handler.
 *
 * Workbox asks for one entry at a time, waiting for each: hundreds of small files, so an update took
 * as many round trips one after another. The next few it will ask for are fetched here meanwhile, by
 * the same request it would make, and handed over when it asks. Workbox still stores every one, in
 * its order, and one that failed fails the install when it is asked for, as it does by itself.
 *
 * It fetches only the entries this device lacks, and says nothing meanwhile.
 * So the total is not the build's size but what is missing here: at install, before anything is
 * written, this reads which cache keys the precache already holds, then the build's list of entries
 * with their sizes (precache-manifest.json, written beside version.json by vite.config.ts) and sums
 * the ones it lacks. The bytes are counted as the bodies stream in, from the fetches Workbox makes
 * for those entries, and posted to every window of the origin as
 * `{type: 'CITADEL_PRECACHE_PROGRESS', received, total}` (src/lib/pwa/precache-count.ts reads it).
 * The page is stored only if it is this build's own: while a deploy is half way out the site can answer
 * with the old one, which would be kept under the new build's revision and never fetched again.
 * Nothing is posted when the total is unknown: the banner then shows an indeterminate bar, never an
 * invented one.
 */
(function countPrecacheBytes(scope) {
  'use strict';

  var MESSAGE = 'CITADEL_PRECACHE_PROGRESS';
  /** A page that pressed Reload after the counting began asks for the count so far. */
  var QUERY = 'CITADEL_PRECACHE_PROGRESS_QUERY';
  var MANIFEST = 'precache-manifest.json';
  /** Workbox's own names (workbox-core cacheNames, workbox-precaching createCacheKey). */
  var CACHE = 'workbox-precache-v2-' + scope.registration.scope;
  var REVISION = '__WB_REVISION__';
  var POST_EVERY_MS = 100;
  /**
   * Downloads at once, the one Workbox waits for included: at 1, nothing is fetched ahead of it.
   * Chromium lets an installing worker have about three on the network, whatever is asked here.
   */
  var AT_ONCE = 8;
  /** What may be held for Workbox at once: a phone's worker has little memory. */
  var AHEAD_BYTES = 8 * 1024 * 1024;

  var plan = null;
  /** Lacking entries nobody has asked for yet, in the order Workbox will. */
  var queue = [];
  /** By URL, fetched ahead and not asked for yet: {cache, size, response}. */
  var ahead = new Map();
  /** URLs Workbox asked for, before or after the plan was read. */
  var asked = new Set();
  /** One failed: the install will, so nothing more is started for it. */
  var broken = false;
  /** Bytes per URL fetched during this install: Workbox's first fetches may start before the plan is read. */
  var counts = new Map();
  var lastPost = 0;
  var installing = false;

  function post(force) {
    if (plan === null || plan.total <= 0) return;
    var now = Date.now();
    if (!force && now - lastPost < POST_EVERY_MS) return;
    lastPost = now;
    var received = 0;
    plan.missing.forEach(function (url) { received += counts.get(url) || 0; });
    var message = { type: MESSAGE, received: Math.min(received, plan.total), total: plan.total };
    scope.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then(function (clients) {
      clients.forEach(function (client) { client.postMessage(message); });
    });
  }

  /** The entries this device lacks and their total, from the keys held before Workbox wrote any. */
  function planFrom(heldKeys) {
    return scope.fetch(new URL(MANIFEST, scope.registration.scope).href, { cache: 'no-store' })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (entries) {
        if (!Array.isArray(entries)) return null;
        var held = new Set(heldKeys);
        var missing = new Set();
        var lacking = [];
        var total = 0;
        entries.forEach(function (entry) {
          var url = new URL(entry.url, scope.registration.scope);
          var key = new URL(url.href);
          if (entry.revision) key.searchParams.set(REVISION, entry.revision);
          if (held.has(key.href) || typeof entry.size !== 'number') return;
          missing.add(url.href);
          // Workbox's own choice of cache mode (PrecacheController.addToCacheList).
          lacking.push({ url: url.href, cache: entry.revision ? 'reload' : 'default', size: entry.size });
          total += entry.size;
        });
        return { missing: missing, lacking: lacking, total: total };
      });
  }

  /** `response`, its body counted as it streams in. Counted per fetch, so a URL never counts twice. */
  function counted(url, response) {
    if (response.body === null) return response;
    var received = 0;
    return again(response, response.body.pipeThrough(new TransformStream({
      transform: function (chunk, controller) {
        received += chunk.byteLength;
        counts.set(url, Math.max(counts.get(url) || 0, received));
        post(false);
        controller.enqueue(chunk);
      },
      flush: function () { post(true); },
    })));
  }

  function again(response, body) {
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  }

  /** This build's page, or a failed install: the next one asks again. Its entry chunk is in sw.js (src/build/worker-shell-entry.ts). */
  function ownPage(url, response) {
    if (url !== scope.registration.scope || !response.ok) return response;
    var entry = scope.__CITADEL_SHELL_ENTRY__;
    return response.clone().text().then(function (html) {
      if (typeof entry === 'string' && html.includes('"' + entry + '"')) return response;
      throw new Error('the site answered with the page of another build than ' + entry);
    });
  }

  /** Read to its end now: an unread body would hold its connection until Workbox came to it. */
  function readWhole(response) {
    if (!response.ok) broken = true;
    if (response.body === null) return response;
    return response.blob().then(function (blob) { return again(response, blob); });
  }

  function fetchAhead() {
    var held = 0;
    ahead.forEach(function (entry) { held += entry.size; });
    while (!broken && queue.length > 0 && ahead.size < AT_ONCE - 1 && (held === 0 || held + queue[0].size <= AHEAD_BYTES)) {
      var next = queue.shift();
      held += next.size;
      startAhead(next);
    }
  }

  function startAhead(entry) {
    var response = networkFetch(new Request(entry.url, { cache: entry.cache, credentials: 'same-origin' }))
      .then(function (answer) { return ownPage(entry.url, answer); })
      .then(function (answer) { return readWhole(counted(entry.url, answer)); });
    // Workbox hears of a failure when it asks for this entry; until then nobody else is listening.
    response.catch(function () { broken = true; });
    ahead.set(entry.url, { cache: entry.cache, size: entry.size, response: response });
  }

  /** What was fetched ahead for this request, or null where none was, or it was not the same request. */
  function takeAhead(input, init) {
    if (typeof input === 'string') return null;
    var entry = ahead.get(input.url);
    ahead.delete(input.url);
    asked.add(input.url);
    queue = queue.filter(function (waiting) { return waiting.url !== input.url; });
    var same = entry !== undefined && init === undefined && input.method === 'GET' && input.integrity === ''
      && input.cache === entry.cache && input.credentials === 'same-origin';
    return same ? entry.response : null;
  }

  scope.addEventListener('install', function () {
    installing = true;
    counts = new Map();
    plan = null;
    queue = [];
    ahead = new Map();
    asked = new Set();
    broken = false;
    // The keys first, synchronously queued ahead of Workbox's first write, which waits on the network.
    scope.caches.open(CACHE)
      .then(function (cache) { return cache.keys(); })
      .then(function (requests) { return planFrom(requests.map(function (request) { return request.url; })); })
      .then(function (found) {
        plan = found;
        post(true);
        if (found === null) return;
        queue = found.lacking.filter(function (entry) { return !asked.has(entry.url); });
        fetchAhead();
      })
      .catch(function () { plan = null; });
  });
  scope.addEventListener('activate', function () { installing = false; });
  scope.addEventListener('message', function (event) {
    if (installing && event.data && event.data.type === QUERY) post(true);
  });

  var networkFetch = scope.fetch.bind(scope);
  scope.fetch = function (input, init) {
    if (!installing) return networkFetch(input, init);
    var url = typeof input === 'string' ? new URL(input, scope.location.href).href : input.url;
    var ready = takeAhead(input, init);
    fetchAhead();
    if (ready !== null) return ready;
    return networkFetch(input, init).then(function (response) { return ownPage(url, response); }).then(function (response) {
      return plan !== null && !plan.missing.has(url) ? response : counted(url, response);
    });
  };
})(self);
