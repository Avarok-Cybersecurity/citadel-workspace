/**
 * The loader for wake_seal.wasm (citadel-wake-seal: a wake notice sealed to a device's
 * ML-KEM-768 key). One classic script for every host: the service worker imports it
 * (public/push-sw.js), the tenant object imports it for its side effect
 * (deploy/tenant-worker/control/push/wake-seal.mjs). It defines `globalThis.CitadelWakeSeal`.
 *
 * `CitadelWakeSeal.instantiate(moduleOrBytes)` resolves to `{ keypair, checkPublicKey, seal,
 * open, openNotice }`. The module imports nothing; every random byte comes from the caller.
 */
(function defineWakeSeal(scope) {
  'use strict';

  var FAILURES = {
    '-1': 'bad-public-key', '-2': 'bad-secret-key', '-3': 'not-sealed', '-4': 'rejected', '-5': 'buffer-too-small',
    '-6': 'malformed', '-7': 'unknown-version', '-8': 'bad-signature', '-9': 'other-device', '-10': 'expired',
  };
  /** Room for the JSON of any notice: its strings are capped at 255 bytes each, escaped at most six-fold. */
  var NOTICE_JSON_CAP = 16384;

  function WakeSealError(code) {
    var error = new Error('wake seal: ' + code);
    error.name = 'WakeSealError';
    error.code = code;
    return error;
  }

  function bind(instance) {
    var e = instance.exports;
    var size = function (which) { return e.wake_sizes(which); };
    var PUBLIC_KEY_LEN = size(0);
    var SECRET_KEY_LEN = size(1);
    var OVERHEAD = size(2);
    var KEYGEN_RANDOM_LEN = size(3);
    var SEAL_RANDOM_LEN = size(4);

    /** Runs `use(pointers)` with each input copied in and each output allocated; frees all of them. */
    function call(inputs, outputLengths, use) {
      var held = [];
      try {
        var ins = inputs.map(function (bytes) {
          var ptr = e.wake_alloc(bytes.length);
          held.push([ptr, bytes.length]);
          new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
          return [ptr, bytes.length];
        });
        var outs = outputLengths.map(function (len) {
          var ptr = e.wake_alloc(len);
          held.push([ptr, len]);
          return [ptr, len];
        });
        var result = use(ins, outs);
        if (result < 0) throw WakeSealError(FAILURES[String(result)] || 'failed ' + result);
        var read = function (i, len) { return new Uint8Array(e.memory.buffer, outs[i][0], len).slice(); };
        return { result: result, read: read };
      } finally {
        held.forEach(function (h) { e.wake_free(h[0], h[1]); });
      }
    }

    function exactly(bytes, len, what) {
      if (!ArrayBuffer.isView(bytes) || bytes.byteLength !== len) throw new Error('wake seal: ' + what + ' is ' + len + ' bytes');
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }

    function asBytes(bytes, what) {
      if (!ArrayBuffer.isView(bytes)) throw new Error('wake seal: ' + what + ' is bytes');
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }

    return Object.freeze({
      PUBLIC_KEY_LEN: PUBLIC_KEY_LEN,
      SECRET_KEY_LEN: SECRET_KEY_LEN,
      OVERHEAD: OVERHEAD,
      KEYGEN_RANDOM_LEN: KEYGEN_RANDOM_LEN,
      SEAL_RANDOM_LEN: SEAL_RANDOM_LEN,
      /** `{ publicKey, secretKey }` from KEYGEN_RANDOM_LEN random bytes. */
      keypair: function (random) {
        var done = call([exactly(random, KEYGEN_RANDOM_LEN, 'key randomness')], [PUBLIC_KEY_LEN, SECRET_KEY_LEN], function (i, o) {
          return e.wake_keypair(i[0][0], i[0][1], o[0][0], o[0][1], o[1][0], o[1][1]);
        });
        return { publicKey: done.read(0, PUBLIC_KEY_LEN), secretKey: done.read(1, SECRET_KEY_LEN) };
      },
      /** Whether a notice can be sealed to `publicKey` (ML-KEM-768, FIPS 203's modulus check). */
      checkPublicKey: function (publicKey) {
        try {
          call([asBytes(publicKey, 'a public key')], [], function (i) { return e.wake_check_public_key(i[0][0], i[0][1]); });
          return true;
        } catch (error) {
          if (error.code === 'bad-public-key') return false;
          throw error;
        }
      },
      /** `notice` sealed to `publicKey`, with SEAL_RANDOM_LEN random bytes. */
      seal: function (publicKey, notice, random) {
        var bytes = asBytes(notice, 'a notice');
        var done = call([asBytes(publicKey, 'a public key'), bytes, exactly(random, SEAL_RANDOM_LEN, 'seal randomness')], [OVERHEAD + bytes.length], function (i, o) {
          return e.wake_seal(i[0][0], i[0][1], i[1][0], i[1][1], i[2][0], i[2][1], o[0][0], o[0][1]);
        });
        return done.read(0, done.result);
      },
      /** The notice inside `sealed`; throws a WakeSealError (`not-sealed`, `rejected`, ...) otherwise. */
      open: function (secretKey, sealed) {
        var bytes = asBytes(sealed, 'a sealed notice');
        var done = call([asBytes(secretKey, 'a secret key'), bytes], [Math.max(0, bytes.length - OVERHEAD)], function (i, o) {
          return e.wake_open(i[0][0], i[0][1], i[1][0], i[1][1], o[0][0], o[0][1]);
        });
        return done.read(0, done.result);
      },
      /**
       * What a signed notice (v2) says, once `verifyingKey` (the server's wake key) is proven to
       * have signed it for `deviceId` and it is live at `nowMs`: `{ kind, issuedAtMs, expiresAtMs,
       * server, account, deviceId, ... }`, every number a decimal string. Throws a WakeSealError
       * (`bad-signature`, `other-device`, `expired`, `malformed`, `unknown-version`) otherwise.
       */
      openNotice: function (verifyingKey, notice, deviceId, nowMs) {
        if (typeof deviceId !== 'string') throw new Error('wake seal: a device id is text');
        if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new Error('wake seal: the time is whole milliseconds');
        var device = new TextEncoder().encode(deviceId);
        var done = call([asBytes(verifyingKey, 'a verifying key'), asBytes(notice, 'a notice'), device], [NOTICE_JSON_CAP], function (i, o) {
          return e.wake_open_notice(i[0][0], i[0][1], i[1][0], i[1][1], i[2][0], i[2][1], nowMs, o[0][0], o[0][1]);
        });
        return JSON.parse(new TextDecoder().decode(done.read(0, done.result)));
      },
    });
  }

  scope.CitadelWakeSeal = Object.freeze({
    instantiate: function (moduleOrBytes) {
      return WebAssembly.instantiate(moduleOrBytes, {}).then(function (made) {
        return bind(made instanceof WebAssembly.Instance ? made : made.instance);
      });
    },
  });
})(globalThis);
