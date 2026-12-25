/**
 * What this browser trusts a push's signed notice (v2) from: for each of its certified device ids,
 * the wake key (ML-DSA-44) of the server that device registered with. The page hands each one to
 * the service worker when it registers the device (src/lib/push/wake-anchor.ts), which keeps them
 * here. A classic script (public/push-sw.js imports it) defining `globalThis.CitadelWakeAnchors`.
 *
 * `verify(seal, anchors, notice, nowMs)` is the only way a push's notice reaches the page or the
 * notification: `{bytes, fields}` (the notice, and what it says as `openNotice` reads it) if one
 * anchor's key signed it for that anchor's device and it has not expired, and null otherwise
 * (unsigned, forged, another device's, expired, or no anchor at all).
 *
 * `indexedDbStore(indexedDB)`: `put(deviceId, verifyingKey)`, `remove(deviceId)`, `all()`.
 * `answer(store, data)`: the worker's reply to a page's anchor message, or null if it is not one.
 */
(function defineWakeAnchors(scope) {
  'use strict';

  var DB = 'citadel-wake-anchors';
  var STORE = 'anchors';
  /** src/lib/push/wake-anchor.ts posts these; the worker's test holds the two equal. */
  var TRUST_MESSAGE = 'citadel-wake-anchor';
  var FORGET_MESSAGE = 'citadel-wake-anchor-forget';
  var DEVICE_ID = /^[0-9a-f]{32}$/;
  var VERIFYING_KEY_LEN = 1312;

  function request(r) {
    return new Promise(function (resolve, reject) {
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
    });
  }

  function indexedDbStore(indexedDB) {
    var db = null;
    function open() {
      if (db === null) {
        var r = indexedDB.open(DB, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
        db = request(r).catch(function (error) { db = null; throw error; });
      }
      return db;
    }
    function inStore(mode, use) {
      return open().then(function (d) { return request(use(d.transaction(STORE, mode).objectStore(STORE))); });
    }
    return {
      put: function (deviceId, verifyingKey) { return inStore('readwrite', function (s) { return s.put(verifyingKey, deviceId); }); },
      remove: function (deviceId) { return inStore('readwrite', function (s) { return s.delete(deviceId); }); },
      all: function () {
        return Promise.all([
          inStore('readonly', function (s) { return s.getAllKeys(); }),
          inStore('readonly', function (s) { return s.getAll(); }),
        ]).then(function (got) {
          return got[0].map(function (deviceId, i) { return { deviceId: deviceId, verifyingKey: got[1][i] }; });
        });
      },
    };
  }

  function verify(seal, anchors, notice, nowMs) {
    for (var i = 0; i < anchors.length; i++) {
      try {
        var fields = seal.openNotice(anchors[i].verifyingKey, notice, anchors[i].deviceId, nowMs);
        return { bytes: notice, fields: fields };
      } catch (error) {
        if (!error || error.name !== 'WakeSealError') throw error;
      }
    }
    return null;
  }

  function bytes(value, length) {
    return ArrayBuffer.isView(value) && value.byteLength === length ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice() : null;
  }

  function answer(store, data) {
    if (!data || (data.type !== TRUST_MESSAGE && data.type !== FORGET_MESSAGE)) return null;
    if (typeof data.deviceId !== 'string' || !DEVICE_ID.test(data.deviceId)) return Promise.resolve({ error: 'not a certified device id' });
    var done;
    if (data.type === FORGET_MESSAGE) {
      done = store.remove(data.deviceId);
    } else {
      var key = bytes(data.verifyingKey, VERIFYING_KEY_LEN);
      if (key === null) return Promise.resolve({ error: 'not a wake verifying key' });
      done = store.put(data.deviceId, key);
    }
    return done.then(
      function () { return { ok: true }; },
      function (error) { return { error: String((error && error.message) || error) }; },
    );
  }

  scope.CitadelWakeAnchors = Object.freeze({
    indexedDbStore: indexedDbStore,
    verify: verify,
    answer: answer,
    TRUST_MESSAGE: TRUST_MESSAGE,
    FORGET_MESSAGE: FORGET_MESSAGE,
  });
})(globalThis);
