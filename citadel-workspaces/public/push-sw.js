/**
 * Web Push in the app's service worker: imported by the generated worker (vite.config.ts,
 * workbox `importScripts`), so it is a classic script with no imports of its own.
 *
 * A push carries the server's wake notice and nothing else: no content, no sender. It is sealed
 * for this device and opaque here, so every push shows the same generic notification (browsers
 * revoke push permission from a worker that shows nothing), one at a time under one tag. Clicking
 * it opens or focuses the app and hands the notice to the page, which runs the wake path
 * (src/lib/push/wake.ts) and fetches what is waiting.
 */
(function installPushHandlers(scope) {
  'use strict';

  var TITLE = 'Citadel Workspaces';
  var BODY = 'New message';
  /** One notification at a time: a newer push replaces the older one instead of stacking. */
  var TAG = 'citadel-wake';
  /** src/lib/push/wake.ts reads both of these; test/push-sw.test.ts holds them equal. */
  var WAKE_MESSAGE = 'citadel-push-wake';
  var WAKE_PATH = '/?wake=push';

  function toBase64url(bytes) {
    var binary = '';
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return scope.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /** The notice's bytes as base64url, or null for a push with no payload. */
  function noticeOf(data) {
    if (!data) return null;
    var bytes = new Uint8Array(data.arrayBuffer());
    return bytes.length === 0 ? null : toBase64url(bytes);
  }

  function showWake(notice) {
    return scope.registration.showNotification(TITLE, {
      body: BODY,
      tag: TAG,
      renotify: false,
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
    event.waitUntil(showWake(noticeOf(event.data)));
  });

  scope.addEventListener('notificationclick', function (event) {
    event.notification.close();
    var data = event.notification.data;
    event.waitUntil(openApp(data && typeof data.notice === 'string' ? data.notice : null));
  });
})(self);
