/**
 * The precache download, counted for the update banner (src/lib/pwa/update-progress.ts): imported by
 * the generated worker (vite.config.ts, workbox `importScripts`), so it is a classic script, and it
 * runs before Workbox's own install handler.
 *
 * Workbox precaches silently, one entry at a time, and fetches only the entries this device lacks.
 * So the total is not the build's size but what is missing here: at install, before anything is
 * written, this reads which cache keys the precache already holds, then the build's list of entries
 * with their sizes (precache-manifest.json, written beside version.json by vite.config.ts) and sums
 * the ones it lacks. The bytes are counted as the bodies stream in, from the fetches Workbox makes
 * for those entries, and posted to every window of the origin as
 * `{type: 'CITADEL_PRECACHE_PROGRESS', received, total}` (apply-waiting-update.ts reads it).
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

  var plan = null;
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
        var total = 0;
        entries.forEach(function (entry) {
          var url = new URL(entry.url, scope.registration.scope);
          var key = new URL(url.href);
          if (entry.revision) key.searchParams.set(REVISION, entry.revision);
          if (held.has(key.href) || typeof entry.size !== 'number') return;
          missing.add(url.href);
          total += entry.size;
        });
        return { missing: missing, total: total };
      });
  }

  scope.addEventListener('install', function () {
    installing = true;
    counts = new Map();
    plan = null;
    // The keys first, synchronously queued ahead of Workbox's first write, which waits on the network.
    scope.caches.open(CACHE)
      .then(function (cache) { return cache.keys(); })
      .then(function (requests) { return planFrom(requests.map(function (request) { return request.url; })); })
      .then(function (found) { plan = found; post(true); })
      .catch(function () { plan = null; });
  });
  scope.addEventListener('activate', function () { installing = false; });
  scope.addEventListener('message', function (event) {
    if (installing && event.data && event.data.type === QUERY) post(true);
  });

  var networkFetch = scope.fetch.bind(scope);
  scope.fetch = function (input, init) {
    return networkFetch(input, init).then(function (response) {
      var url = typeof input === 'string' ? new URL(input, scope.location.href).href : input.url;
      if (!installing || response.body === null || (plan !== null && !plan.missing.has(url))) return response;
      var counted = response.body.pipeThrough(new TransformStream({
        transform: function (chunk, controller) {
          counts.set(url, (counts.get(url) || 0) + chunk.byteLength);
          post(false);
          controller.enqueue(chunk);
        },
        flush: function () { post(true); },
      }));
      return new Response(counted, { status: response.status, statusText: response.statusText, headers: response.headers });
    });
  };
})(self);
