/**
 * A peer's sound is heard whatever clock their page stamped it with, measured in Google Chrome.
 *
 * The call's own receive chain, in a real browser: a tone is Opus-encoded, carried as a wire
 * frame is (a u32 of microseconds), decoded, written to the call's audio sink
 * (src/lib/call/remote-stream.ts) and played by an audio element. What that element renders is
 * read back by capturing the tab's own audio, and its energy is the assertion.
 *
 * The sender's blocks are stamped 600 s ahead of this page's clock, as a peer's are when their tab
 * has been open ten minutes longer than the listener's. Chrome 159 holds such a block until its
 * time comes, so the peer was never heard while every counter read healthy. Playwright's bundled
 * Chromium (147) plays it regardless and cannot see the fault, which is why this runs in the
 * installed Google Chrome (`channel: 'chrome'`; CALL_AUDIO_CHANNEL overrides), with a window: a
 * headless Chrome renders no sound. The meter proves itself first on a tone the browser makes.
 *
 * It reports, without judging, what the browser does with the same blocks written straight to a
 * track generator: "held" is the browser this check exists for, and there the check fails if the
 * sink stops stamping blocks on the listener's clock.
 */
import { chromium } from 'playwright';
import { build } from 'vite';
import { join } from 'node:path';

const APP_ROOT = process.cwd();
const CHANNEL = process.env.CALL_AUDIO_CHANNEL ?? 'chrome';
/** How far ahead of the listener's clock the sender's page is. */
const SENDER_AHEAD_SECONDS = 600;
/** Of the rendered blocks in the measured window, the share that must carry the tone. */
const HEARD_SHARE = 0.8;

// The call's own sink, built as the app builds it (Vite resolves the `@/` alias and the audio
// worklet's `?worker&url` import) and handed to the page as one script.
const built = await build({
  root: APP_ROOT, configFile: false, logLevel: 'silent',
  resolve: { alias: { '@': join(APP_ROOT, 'src') } },
  build: { write: false, minify: false, lib: { entry: join(APP_ROOT, 'src/lib/call/remote-stream.ts'), formats: ['iife'], name: 'callSink' } },
});
const SINK = (Array.isArray(built) ? built[0] : built).output.find((chunk) => chunk.type === 'chunk' && chunk.isEntry).code;

/** Runs in the page: the tone through the chain to `write`, and the share of rendered blocks that carry it. */
async function heardShare({ aheadSeconds, throughSink, oscillator }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  if (oscillator) {
    // The meter's own proof: a tone the browser makes itself, which no timestamp can hold back.
    const context = new AudioContext();
    const tone = context.createOscillator();
    const level = context.createGain();
    level.gain.value = 0.3;
    tone.connect(level).connect(context.destination);
    tone.start();
  }
  const wrap = (micros) => Math.floor(micros) % 0x1_0000_0000;
  const element = document.createElement('audio');
  document.body.append(element);
  let write = (data) => data.close();
  if (oscillator) {
    // Nothing to play: the chain still runs, so the measurement is taken the same way.
  } else if (throughSink) {
    const sink = window.callSink.createRemoteAudioSink(() => performance.now() * 1000);
    element.srcObject = sink.stream;
    write = (data) => sink.write(data);
  } else {
    const track = new MediaStreamTrackGenerator({ kind: 'audio' });
    const writer = track.writable.getWriter();
    element.srcObject = new MediaStream([track]);
    write = (data) => void writer.write(data).catch(() => data.close());
  }
  if (!oscillator) await element.play();

  let decoded = 0;
  const decoder = new AudioDecoder({ output: (data) => { decoded += 1; write(data); }, error: (error) => { throw error; } });
  decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
  const encoder = new AudioEncoder({
    output: (chunk) => {
      const payload = new Uint8Array(chunk.byteLength);
      chunk.copyTo(payload);
      decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: wrap(chunk.timestamp), data: payload }));
    },
    error: (error) => { throw error; },
  });
  encoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: 32000 });

  // The sender's microphone: 10 ms blocks stamped with the sender page's age.
  const senderStart = performance.now() * 1000 + aheadSeconds * 1_000_000;
  const started = performance.now();
  let block = 0;
  let sending = true;
  void (async () => {
    while (sending) {
      const wait = started + block * 10 - performance.now();
      if (wait > 0) await sleep(wait);
      const samples = new Float32Array(480);
      for (let i = 0; i < 480; i += 1) samples[i] = 0.3 * Math.sin((2 * Math.PI * 440 * (block * 480 + i)) / 48000);
      const data = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfChannels: 1, numberOfFrames: 480, timestamp: Math.round(senderStart + block * 10000), data: samples });
      encoder.encode(data);
      data.close();
      block += 1;
    }
  })();

  const capture = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { suppressLocalAudioPlayback: true }, preferCurrentTab: true });
  const rendered = capture.getAudioTracks()[0];
  if (rendered === undefined) throw new Error('the tab capture has no audio track');
  const reader = new MediaStreamTrackProcessor({ track: rendered }).readable.getReader();
  const measureFrom = performance.now() + 2000;
  const measureTo = measureFrom + 4000;
  let blocks = 0;
  let heard = 0;
  while (performance.now() < measureTo) {
    const { value, done } = await Promise.race([reader.read(), sleep(2000).then(() => ({ done: true, value: undefined }))]);
    if (done || value === undefined) break;
    const samples = new Float32Array(value.numberOfFrames);
    value.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
    value.close();
    if (performance.now() < measureFrom) continue;
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    blocks += 1;
    if (Math.sqrt(sum / samples.length) > 0.01) heard += 1;
  }
  sending = false;
  for (const track of capture.getTracks()) track.stop();
  return { decoded, blocks, heard, share: blocks === 0 ? 0 : heard / blocks, playing: !element.paused };
}

const browser = await chromium.launch({
  // Headed: a headless Chrome renders no sound, so there would be nothing to measure. CI gives it a display (xvfb).
  channel: CHANNEL, headless: false,
  args: ['--autoplay-policy=no-user-gesture-required', '--auto-accept-this-tab-capture'],
});
let failed = false;
try {
  const measure = async (options) => {
    const context = await browser.newContext();
    // Nothing leaves the machine: one stub page, everything else refused.
    await context.route('**/*', (route) => (route.request().url() === 'https://call-audio.test/'
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>call audio</title>' })
      : route.abort()));
    const page = await context.newPage();
    await page.goto('https://call-audio.test/');
    await page.addScriptTag({ content: SINK });
    const result = await page.evaluate(heardShare, options);
    await context.close();
    return result;
  };
  console.log(`Google Chrome channel "${CHANNEL}", version ${browser.version()}; sender page ${SENDER_AHEAD_SECONDS} s older than the listener's.`);

  const meter = await measure({ aheadSeconds: 0, throughSink: false, oscillator: true });
  if (meter.blocks === 0 || meter.share < HEARD_SHARE) {
    console.error(`  [FAIL] the meter hears a tone the browser itself makes (${meter.heard} of ${meter.blocks} rendered blocks carry it)`);
    console.error('\nThis browser renders no sound that a tab capture can read here, so nothing below could be measured. That is a fault of this environment or of the check, not of the call.');
    process.exit(2);
  }
  console.log(`  [pass] the meter hears a tone the browser itself makes (${meter.heard} of ${meter.blocks} rendered blocks)`);

  const bare = await measure({ aheadSeconds: SENDER_AHEAD_SECONDS, throughSink: false });
  console.log(`  [info] straight to a track generator: ${bare.share >= HEARD_SHARE ? 'played' : 'held (this browser plays a block at its timestamp)'} `
    + `(${bare.heard} of ${bare.blocks} rendered blocks carry the tone; ${bare.decoded} decoded)`);

  for (const [name, aheadSeconds] of [['a peer whose page is older than this one', SENDER_AHEAD_SECONDS], ['a peer whose page is the same age', 0]]) {
    const through = await measure({ aheadSeconds, throughSink: true });
    const ok = through.blocks > 0 && through.share >= HEARD_SHARE;
    failed ||= !ok;
    console.log(`  [${ok ? 'pass' : 'FAIL'}] ${name} is heard through the call's audio sink `
      + `(${through.heard} of ${through.blocks} rendered blocks carry the tone; ${through.decoded} decoded, element ${through.playing ? 'playing' : 'paused'})`);
  }
} finally {
  await browser.close();
}
if (failed) {
  console.error('\nA peer is not heard: the sink must stamp decoded sound on the listener\'s clock (src/lib/call/local-audio-clock.ts).');
  process.exit(1);
}
console.log('\nA peer is heard whatever clock stamped their sound.');
