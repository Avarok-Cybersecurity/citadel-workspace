// Citadel loopback WebTransport check: paste into Safari's console on https://example.com/
// while a branch agent runs with:
//   citadel-workspace-internal-service --bind 127.0.0.1:22345 --allowed-origins https://example.com \
//     --backend filesystem --data-dir /tmp/wt-check ... (the usual --stun-servers etc.)
// LINK is the one line in /tmp/wt-check/loopback-wt/link ("<port>.<hash>").
(async (LINK) => {
  const [port, hex] = LINK.trim().split('.');
  const value = new Uint8Array(hex.match(/../g).map((b) => parseInt(b, 16)));
  const t0 = performance.now();
  const wt = new WebTransport(`https://127.0.0.1:${port}/citadel-agent/v1`, { serverCertificateHashes: [{ algorithm: 'sha-256', value }] });
  await wt.ready;
  const readFrame = async (reader, buf = new Uint8Array(0)) => {
    const need = async (n) => { while (buf.length < n) { const { value: v, done } = await reader.read(); if (done) throw new Error('stream ended'); const b = new Uint8Array(buf.length + v.length); b.set(buf); b.set(v, buf.length); buf = b; } };
    await need(4); const len = new DataView(buf.buffer, buf.byteOffset).getUint32(0); await need(4 + len);
    const text = new TextDecoder().decode(buf.slice(4, 4 + len)); buf = buf.slice(4 + len); return { text, rest: buf };
  };
  const uni = (await wt.incomingUnidirectionalStreams.getReader().read()).value.getReader();
  const announced = JSON.parse((await readFrame(uni)).text);
  const bidi = await wt.createBidirectionalStream();
  const ask = new TextEncoder().encode(JSON.stringify({ Request: { GetSessions: { request_id: crypto.randomUUID() } } }));
  const w = bidi.writable.getWriter(); const head = new Uint8Array(4); new DataView(head.buffer).setUint32(0, ask.length);
  await w.write(head); await w.write(ask);
  const reader = bidi.readable.getReader(); let rest = new Uint8Array(0), answer = '';
  for (let i = 0; i < 20 && !answer.includes('GetSessions'); i++) ({ text: answer, rest } = await readFrame(reader, rest));
  wt.close();
  const result = { ready_ms: Math.round(performance.now() - t0), announced_matches_link: announced.hashes?.[0] === hex, answer: answer.slice(0, 120) };
  console.log('CITADEL-WT', JSON.stringify(result));
  return result;
})('PASTE-LINK-HERE');
