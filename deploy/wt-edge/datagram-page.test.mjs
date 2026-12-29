// node --test deploy/wt-edge/datagram-page.test.mjs: the page's loop against an in-memory
// WebTransport whose `/probe` echoes what it carries, the way the edge's does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measure } from './datagram-page.mjs';
import { summarise } from './datagram-verdict.mjs';

/** A WebTransport class: echoes each datagram up to `ceiling` bytes unless `lose(seq)`; `webkit`
 * offers only createWritable(); `refuseOver` rejects larger writes the way a page may. */
function fakeWebTransport({ ceiling = 1200, lose = () => false, webkit = false, refuseOver = Infinity, opens = true } = {}) {
  return class {
    constructor() {
      let push;
      this.ready = opens ? Promise.resolve() : Promise.reject(new Error('handshake refused'));
      const readable = new ReadableStream({ start: (c) => (push = c) });
      const writable = () =>
        new WritableStream({
          write(d) {
            if (d.byteLength > refuseOver) throw new Error('too large');
            const seq = new DataView(d.buffer).getUint32(0);
            if (d.byteLength <= ceiling && !lose(seq)) setTimeout(() => push.enqueue(d.slice()), 1);
          },
        });
      this.datagrams = { readable, maxDatagramSize: 1024, ...(webkit ? { createWritable: writable } : { writable: writable() }) };
    }
    close() {}
  };
}

const run = async (options, size, count = 40) => {
  globalThis.WebTransport = fakeWebTransport(options);
  try {
    return await measure({ url: 'https://relay/probe', size, count, interval: 2 });
  } finally {
    delete globalThis.WebTransport;
  }
};

test('every datagram that fits is echoed, numbered and timed from the moment the session is ready', async () => {
  const r = await run({}, 1200);
  assert.equal(r.sends.length, 40);
  assert.ok(r.sends.every((s) => s.echoed && !s.refused));
  assert.ok(r.sends.every((s, i) => i === 0 || s.at >= r.sends[i - 1].at));
  assert.equal(r.maxDatagramSize, 1024);
});

test('one above the ceiling is sent and never echoed, as in Chromium and WebKit', async () => {
  const r = await run({}, 1250);
  assert.ok(r.sends.every((s) => !s.echoed));
});

test('the echoes lost are the ones counted lost', async () => {
  const r = await run({ lose: (seq) => seq === 3 || seq === 7 }, 800);
  assert.deepEqual(r.sends.flatMap((s, i) => (s.echoed ? [] : [i])), [3, 7]);
  assert.equal(summarise({ size: 800, maxDatagramSize: 1024, readyMs: r.readyMs, sends: r.sends }).earlyMissing, 2);
});

test("WebKit's createWritable() is used when there is no writable", async () => {
  const r = await run({ webkit: true }, 200);
  assert.ok(r.sends.every((s) => s.echoed));
});

test('a write the page refuses is counted refused, not echoed', async () => {
  const r = await run({ refuseOver: 1000 }, 1150);
  assert.ok(r.sends.every((s) => s.refused && !s.echoed));
});

test('a session that does not open, or a browser without WebTransport, is an error, not a run', async () => {
  assert.match((await run({ opens: false }, 200)).error, /did not open: handshake refused/);
  assert.match((await measure({ url: 'x', size: 200, count: 1, interval: 1 })).error, /WebTransport is not defined/);
});
