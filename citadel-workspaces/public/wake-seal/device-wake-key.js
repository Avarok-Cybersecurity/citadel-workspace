/**
 * This device's wake key: the ML-KEM-768 key pair every push's notice is sealed to (wake-seal.js).
 * Made, kept and used only in the service worker, so the secret never reaches a page. A classic
 * script (public/push-sw.js imports it) defining `globalThis.CitadelDeviceWakeKey`.
 *
 * The secret is stored encrypted under an AES-GCM key that is non-extractable: IndexedDB keeps
 * that CryptoKey, and no script, the worker's included, can read its bytes. Where the platform
 * backs such keys with hardware, the secret is as safe as that; elsewhere it is no worse than
 * the browser's own key storage.
 *
 * `create({ subtle, random, store, seal })`: `random(n)` gives n CSPRNG bytes, `store` keeps one
 * record (`get()`, `add(record)` resolving false if one is already there), `seal()` resolves to
 * the instantiated wake seal. `indexedDbStore(indexedDB)` is the store the worker uses.
 */
(function defineDeviceWakeKey(scope) {
  'use strict';

  var DB = 'citadel-push';
  var STORE = 'wake-key';
  var RECORD = 'device';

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
        db = request(r);
      }
      return db;
    }
    function inStore(mode, use) {
      return open().then(function (d) { return request(use(d.transaction(STORE, mode).objectStore(STORE))); });
    }
    return {
      get: function () { return inStore('readonly', function (s) { return s.get(RECORD); }).then(function (v) { return v === undefined ? null : v; }); },
      add: function (record) {
        return inStore('readwrite', function (s) { return s.add(record, RECORD); }).then(
          function () { return true; },
          function (error) { if (error && error.name === 'ConstraintError') return false; throw error; },
        );
      },
    };
  }

  function create(io) {
    var making = null;

    function make() {
      return Promise.all([io.seal(), io.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])]).then(function (got) {
        var seal = got[0];
        var wrapKey = got[1];
        var pair = seal.keypair(io.random(seal.KEYGEN_RANDOM_LEN));
        var iv = io.random(12);
        return io.subtle.encrypt({ name: 'AES-GCM', iv: iv }, wrapKey, pair.secretKey).then(function (wrapped) {
          pair.secretKey.fill(0);
          return { publicKey: pair.publicKey, wrapKey: wrapKey, iv: iv, wrappedSecret: new Uint8Array(wrapped) };
        });
      });
    }

    /** The stored record, made once: a second maker loses the add and reads the first's. */
    function record() {
      return io.store.get().then(function (found) {
        if (found !== null) return found;
        making = making || make().then(function (made) {
          return io.store.add(made).then(function (added) { return added ? made : io.store.get(); });
        }).finally(function () { making = null; });
        return making;
      });
    }

    return Object.freeze({
      /** The public key a push registration carries (1184 bytes). */
      publicKey: function () {
        return record().then(function (r) { return new Uint8Array(r.publicKey); });
      },
      /**
       * The notice inside `sealed`. Rejects when this device has no wake key yet (nothing can
       * have been sealed to it) or the seal does not open: `not-sealed`, `rejected`.
       */
      open: function (sealed) {
        return Promise.all([io.store.get(), io.seal()]).then(function (got) {
          var r = got[0];
          var seal = got[1];
          if (r === null) {
            var none = new Error('this device has no wake key');
            none.code = 'no-wake-key';
            throw none;
          }
          return io.subtle.decrypt({ name: 'AES-GCM', iv: r.iv }, r.wrapKey, r.wrappedSecret).then(function (plain) {
            var secret = new Uint8Array(plain);
            try {
              return seal.open(secret, sealed);
            } finally {
              secret.fill(0);
            }
          });
        });
      },
    });
  }

  scope.CitadelDeviceWakeKey = Object.freeze({ create: create, indexedDbStore: indexedDbStore });
})(globalThis);
