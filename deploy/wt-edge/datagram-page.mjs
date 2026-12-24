// The measurement loop that runs in the page (browser-datagrams.mjs passes it to page.evaluate),
// so it is self-contained: no import, no closure, only the page's own WebTransport. Tested in
// Node against an in-memory WebTransport (datagram-page.test.mjs).

/** Runs in the page: one session, COUNT datagrams of `size` bytes from the moment it is ready. */
export async function measure({ url, size, count, interval }) {
  const sleep = (t) => new Promise((r) => setTimeout(r, t));
  if (typeof WebTransport === 'undefined') return { error: 'WebTransport is not defined in this browser' };
  let wt;
  const t0Dial = performance.now();
  try {
    wt = new WebTransport(url);
    await wt.ready;
  } catch (e) {
    return { error: `the session did not open: ${e?.message ?? e}` };
  }
  const t0 = performance.now();
  const readyMs = Math.round(t0 - t0Dial);
  const sends = Array.from({ length: count }, () => ({ at: 0, refused: false, echoed: false }));
  const reader = wt.datagrams.readable.getReader();
  void (async () => {
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      if (r.value.byteLength >= 4) {
        const seq = new DataView(r.value.buffer, r.value.byteOffset).getUint32(0);
        if (seq < count) sends[seq].echoed = true;
      }
    }
  })().catch(() => {});
  const writable = typeof wt.datagrams.createWritable === 'function' ? wt.datagrams.createWritable() : wt.datagrams.writable;
  const writer = writable.getWriter();
  for (let seq = 0; seq < count; seq += 1) {
    const wait = t0 + seq * interval - performance.now();
    if (wait > 0) await sleep(wait);
    const datagram = new Uint8Array(size);
    new DataView(datagram.buffer).setUint32(0, seq);
    sends[seq].at = performance.now() - t0;
    // Not awaited past the next interval: a write that waits for room would pace the run.
    writer.write(datagram).catch(() => (sends[seq].refused = true));
  }
  await sleep(1500);
  const maxDatagramSize = wt.datagrams.maxDatagramSize;
  wt.close();
  return { readyMs, maxDatagramSize, sends: sends.map((s) => ({ ...s, echoed: s.echoed && !s.refused })) };
}
