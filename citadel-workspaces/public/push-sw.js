/**
 * Web Push in the app's service worker: imported by the generated worker (vite.config.ts,
 * workbox `importScripts`), so it is a classic script; it imports the wake seal's loader and
 * this device's wake key (public/wake-seal/).
 *
 * A push carries one signed notice (v2: a member's wake, or a mailbox catch-up) and nothing else.
 * Inside the push service's P-256 layer it is sealed, as bytes, to this device's ML-KEM-768 wake
 * key, which only this worker holds. The page is handed the notice only once it opens with that
 * key AND a server this browser registered with signed it for one of this browser's devices and
 * it has not expired (wake-anchors.js). Anything else (another key, altered, unsigned, forged,
 * another device's, expired) hands the page no notice and shows none of its text. It still shows the generic notification: WebKit revokes the subscription of a worker
 * whose push shows nothing (`userVisibleOnly`), which would end push on iOS for good. Every push
 * shows the same generic notification, one at a time under one tag, which a newer push updates. Clicking it opens or focuses the app and hands the opened notice to the
 * page, which runs the wake path (src/lib/push/wake.ts) and fetches what is waiting.
 *
 * The page hands over each server's wake key for the device it registered (`{type:
 * CitadelWakeAnchors.TRUST_MESSAGE}`, or FORGET_MESSAGE when it unregisters) with a MessagePort;
 * the answer is `{ok}` or `{error}`.
 *
 * The page asks for the wake key's public half to register with (src/lib/push/push-browser.ts)
 * by posting `{type: WAKE_KEY_MESSAGE}` with a MessagePort; the answer is `{publicKey}` or
 * `{error}` on that port.
 *
 * When the push service or the browser replaces the subscription (`pushsubscriptionchange`), the
 * worker subscribes again with the same server key: the old subscription's, or, where the event
 * carries none (Firefox), the one the page subscribed with (src/lib/push/lifecycle-idb.ts). It
 * marks the renewal in that database whatever happened, and posts
 * `{type: SUBSCRIPTION_CHANGED_MESSAGE}` to every open app window: the page registers the new
 * subscription with each server (src/lib/push/lifecycle.ts), now or at its next open.
 */
(function installPushHandlers(scope) {
  'use strict';

  scope.importScripts('/wake-seal/wake-seal.js', '/wake-seal/device-wake-key.js', '/wake-seal/wake-anchors.js');

  var TITLE = 'Citadel Workspaces';
  /** True of every wake: a message or an invitation, which the push does not say (nor may it). */
  var BODY = 'Something new is waiting';
  /**
   * One notification at a time: a newer push replaces the older one instead of stacking. Since the
   * agent holds each message to a signed-out member in the server's mailbox (0.15.24), every held
   * message is a push (owner, 2026-12-14): three messages update one notification, not three. The
   * push names no conversation, sender or account (the notice is a mailbox cursor), so the one
   * scope a tag can have without the push saying more is this device.
   */
  var TAG = 'citadel-wake';
  /** The replacing notification alerts again: a newer message is news, not a duplicate. */
  var RENOTIFY = true;
  /** src/lib/push/wake.ts and push-browser.ts read these; the worker's test holds them equal. */
  var WAKE_MESSAGE = 'citadel-push-wake';
  var WAKE_KEY_MESSAGE = 'citadel-wake-key';
  var WAKE_PATH = '/?wake=push';
  var SEAL_URL = '/wake-seal/wake_seal.wasm';
  /** src/lib/push/lifecycle-store.ts names these; the worker's test holds them equal. */
  var SUBSCRIPTION_CHANGED_MESSAGE = 'citadel-push-subscription-changed';
  var LIFECYCLE_DB = 'citadel-push-lifecycle';
  var LIFECYCLE_STORE = 'lifecycle';
  var SERVER_KEY_RECORD = 'server-key';
  var RESUBSCRIBED_RECORD = 'resubscribed';

  var sealing = null;
  /** The wake seal, from the precache (the push may come with no network) or else the network. */
  function seal() {
    sealing = sealing || scope.caches.match(SEAL_URL, { ignoreSearch: true })
      .then(function (cached) { return cached || scope.fetch(SEAL_URL); })
      .then(function (response) {
        if (!response.ok) throw new Error('the wake seal could not be loaded: ' + response.status);
        return response.arrayBuffer();
      })
      .then(function (bytes) { return scope.CitadelWakeSeal.instantiate(bytes); })
      .catch(function (error) { sealing = null; throw error; });
    return sealing;
  }

  var wakeKey = scope.CitadelDeviceWakeKey.create({
    subtle: scope.crypto.subtle,
    random: function (n) { return scope.crypto.getRandomValues(new Uint8Array(n)); },
    store: scope.CitadelDeviceWakeKey.indexedDbStore(scope.indexedDB),
    seal: seal,
  });

  var anchors = scope.CitadelWakeAnchors.indexedDbStore(scope.indexedDB);

  function toBase64url(bytes) {
    var binary = '';
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return scope.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /** The verified notice as base64url; rejects for a push that is not a notice signed for this browser. */
  function openedNotice(data) {
    var sealed = data ? new Uint8Array(data.arrayBuffer()) : new Uint8Array(0);
    return Promise.all([wakeKey.open(sealed), seal(), anchors.all()]).then(function (got) {
      var notice = scope.CitadelWakeAnchors.verify(got[1], got[2], got[0], Date.now());
      if (notice === null) {
        var unverified = new Error('the notice is not signed for this browser by a server it registered with');
        unverified.code = 'unverified';
        throw unverified;
      }
      return toBase64url(notice);
    });
  }

  function showWake(notice) {
    return scope.registration.showNotification(TITLE, {
      body: BODY,
      tag: TAG,
      renotify: RENOTIFY,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { notice: notice },
    });
  }

  function sameOrigin(client) {
    try {
      return new URL(client.url).origin === scope.location.origin;
    } catch (e) {
      return false;
    }
  }

  function settled(r) {
    return new Promise(function (resolve, reject) {
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
    });
  }

  /** One request on the lifecycle store; the database is made as the page makes it (version 1). */
  function lifecycle(mode, use) {
    var opening = scope.indexedDB.open(LIFECYCLE_DB, 1);
    opening.onupgradeneeded = function () {
      if (!opening.result.objectStoreNames || !opening.result.objectStoreNames.contains(LIFECYCLE_STORE)) opening.result.createObjectStore(LIFECYCLE_STORE);
    };
    return settled(opening).then(function (db) { return settled(use(db.transaction(LIFECYCLE_STORE, mode).objectStore(LIFECYCLE_STORE))); });
  }

  function renewalKey(event) {
    var old = event.oldSubscription;
    var key = old && old.options && old.options.applicationServerKey;
    if (key) return Promise.resolve(key);
    return lifecycle('readonly', function (store) { return store.get(SERVER_KEY_RECORD); }).then(function (remembered) {
      if (!remembered) throw new Error('no server key is known to subscribe with');
      return remembered;
    });
  }

  function renew(event) {
    if (event.newSubscription) return Promise.resolve(event.newSubscription);
    return renewalKey(event).then(function (key) {
      return scope.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    });
  }

  function tellOpenApps() {
    return scope.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windows) {
      windows.filter(sameOrigin).forEach(function (app) { app.postMessage({ type: SUBSCRIPTION_CHANGED_MESSAGE }); });
    });
  }

  function openApp(notice) {
    return scope.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windows) {
      var app = windows.filter(sameOrigin)[0];
      if (app) {
        app.postMessage({ type: WAKE_MESSAGE, notice: notice });
        return app.focus();
      }
      var url = notice === null ? WAKE_PATH : WAKE_PATH + '&notice=' + notice;
      return scope.clients.openWindow(url);
    });
  }

  scope.addEventListener('push', function (event) {
    event.waitUntil(openedNotice(event.data).then(showWake, function (error) {
      scope.console.warn('[push] a push that is not a notice signed for this device; shown without a notice: ' + ((error && (error.code || error.message)) || error));
      return showWake(null);
    }));
  });

  scope.addEventListener('notificationclick', function (event) {
    event.notification.close();
    var data = event.notification.data;
    event.waitUntil(openApp(data && typeof data.notice === 'string' ? data.notice : null));
  });

  scope.addEventListener('pushsubscriptionchange', function (event) {
    event.waitUntil(renew(event).catch(function (error) {
      scope.console.warn('[push] the push subscription changed and could not be renewed here; the app subscribes again when it opens: ' + ((error && error.message) || error));
    }).then(function () {
      return lifecycle('readwrite', function (store) { return store.put(true, RESUBSCRIBED_RECORD); });
    }).then(tellOpenApps));
  });

  scope.addEventListener('message', function (event) {
    var data = event.data;
    var port = event.ports && event.ports[0];
    if (!port) return;
    var anchored = scope.CitadelWakeAnchors.answer(anchors, data);
    if (anchored !== null) return event.waitUntil(anchored.then(function (reply) { port.postMessage(reply); }));
    if (!data || data.type !== WAKE_KEY_MESSAGE) return;
    event.waitUntil(wakeKey.publicKey().then(
      function (publicKey) { port.postMessage({ publicKey: publicKey }); },
      function (error) { port.postMessage({ error: String((error && error.message) || error) }); },
    ));
  });
})(self);
