// SPIKE harness: Rune is NOT loaded until the app opens (dynamic import), as production would.
// window.__spike collects timings and counters for probe.mjs.
const s = (window.__spike = {
  marks: {}, frames: 0, applied: 0, refused: [], actions: 0, errors: [], gpuFallback: null,
  firstFrameBytes: null,
});
const mark = (k) => { s.marks[k] = performance.now(); };
const status = (t) => { document.getElementById('status').textContent = t; };
window.addEventListener('error', (e) => s.errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => s.errors.push(String(e.reason)));

let zone = null;

// A software/fallback adapter is treated as none: Rune's CPU painter is faster than SwiftShader.
async function usableAdapter() {
  if (!navigator.gpu) return false;
  const a = await navigator.gpu.requestAdapter().catch(() => null);
  return Boolean(a) && !(a.info?.isFallbackAdapter ?? a.isFallbackAdapter);
}

function applyFrame(bytes) {
  if (!s.firstFrameBytes) s.firstFrameBytes = bytes.slice();
  try {
    zone.apply(bytes);
    s.applied += 1;
  } catch (err) {
    s.refused.push(String(err));
  }
}

async function open() {
  document.getElementById('open').disabled = true;
  mark('click');
  const host = document.getElementById('zone-host');
  const canvas = document.createElement('canvas');
  canvas.id = 'zone';
  host.append(canvas);
  canvas.addEventListener('runegpufallback', (e) => { s.gpuFallback = e.detail; });
  const worker = new Worker('./guest-worker.js');
  status('Loading Rune…');
  const mod = await import('./pkg/zone_host.js');
  mark('imported');
  await mod.default();
  mark('initialised');
  const onAction = (bytes) => { s.actions += 1; worker.postMessage({ type: 'action', bytes }); };
  const onFrame = (elements) => {
    s.frames += 1;
    s.elements = elements;
    if (s.frames === 1) mark('firstDrawn');
    if (s.applied > 0 && !s.marks.firstContent) {
      mark('firstContent');
      const ms = Math.round(s.marks.firstContent - s.marks.click);
      status(`Rune loaded · ${s.cpuOnly ? 'CPU renderer' : 'WebGPU'} · first content ${ms} ms · ${navigator.userAgent.match(/(Version|Chrome)\/[\d.]+/)?.[0] ?? ''}`);
    }
  };
  const rect = host.getBoundingClientRect();
  s.cpuOnly = !(await usableAdapter());
  zone = mod.mount_zone('zone', rect.width, rect.height, s.cpuOnly, onAction, onFrame);
  mark('mounted');
  worker.onmessage = (e) => {
    if (e.data.type === 'frame') applyFrame(e.data.bytes);
    else s.errors.push(e.data.message);
  };
  worker.postMessage({ type: 'init', today: { y: 2026, m: 12, d: 21 } });
}

// Hostile frames straight into the host (as a compromised guest could send): each must be
// refused and leave the tree on screen unchanged.
window.__spikeHostile = () => {
  const before = s.refused.length;
  const replay = s.firstFrameBytes;
  const garbage = new Uint8Array([0xff, 0x00, 0x13, 0x37]);
  const truncated = replay.slice(0, Math.floor(replay.length / 2));
  const trailing = new Uint8Array([...replay, 0]);
  const huge = new Uint8Array(300 * 1024);
  for (const f of [garbage, truncated, trailing, huge, replay]) applyFrame(f);
  return s.refused.slice(before);
};

document.getElementById('open').addEventListener('click', () => {
  open().catch((err) => { s.errors.push(String(err)); status('Failed: ' + err); });
});
