// SPIKE: the sandbox side. The guest module is instantiated with an EMPTY import object, so it
// has no host calls at all: no DOM, no page, no GPU, no network. It only returns frame bytes.
let ex = null;

const frameOut = (len) => new Uint8Array(ex.memory.buffer, ex.cal_out(), len).slice();

async function boot(today) {
  const bytes = await (await fetch('./pkg/calendar_app.wasm')).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  ex = instance.exports;
  const len = ex.cal_init(today.y, today.m, today.d);
  if (len > 0) postMessage({ type: 'frame', bytes: frameOut(len) });
}

function act(action) {
  const p = ex.cal_in(action.length);
  new Uint8Array(ex.memory.buffer, p, action.length).set(action);
  const len = ex.cal_act(action.length);
  if (len > 0) postMessage({ type: 'frame', bytes: frameOut(len) });
}

onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') boot(m.today).catch((err) => postMessage({ type: 'error', message: String(err) }));
  else if (m.type === 'action' && ex) act(m.bytes);
};
