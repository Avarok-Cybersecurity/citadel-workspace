/**
 * A call carries sound and pictures in every browser the app offers calls in.
 *
 * The app's own call session sends a source of known content (a flash and a beep every second)
 * through capture, the encoders, the wire's frame shape, the decoders and the streams its elements
 * play (lib/call-harness), and what arrives is measured. A call that connects, shows its timer and
 * carries silence is the failure this exists for: Safari, every iPhone and Firefox did exactly that.
 *
 * It asserts that media flows and at a sane rate. The delays are printed, never gated: a busy
 * runner stretches them without anything being wrong.
 *
 *   CALL_ENGINES="chromium webkit firefox"   which browsers (default: all three)
 *   CALL_CODEC=vp09                          limit the receiver to one video codec
 *   CALL_MICS="1@48000 2@44100 4@48000"      microphone shapes, channels@rate (default: these three)
 *
 * A microphone delivers whatever its device does, not what getUserMedia asked for: a stereo USB
 * mic at 44.1 kHz, or an audio interface or virtual device with four or more channels. Every shape
 * is sent through the track-transform route, where the encoder sees the device's own format; the
 * worklet route resamples into the call's own 48 kHz mono graph, so one shape covers it.
 */
import * as playwright from 'playwright';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';

const SECONDS = 8;
/** The fake source is 0.35 RMS while it beeps; noise and codec error are far below this. */
const MIN_AUDIO_PEAK = 0.1;
/** Half the beeps may be lost to a slow start; fewer means sound that comes and goes. */
const MIN_BEEPS = SECONDS / 2;
/** Enough to read as video, low enough for a software encoder on two shared cores. */
const MIN_FPS = 5;
/** The camera's 30 a second and a little jitter; the old fallback sent 60 to 120. */
const MAX_SENT_FPS = 33;

const ENGINES = (process.env.CALL_ENGINES ?? 'chromium webkit firefox').split(' ');
/** Chromium has both routes; the others have only the one without track transforms. */
const MICS = (process.env.CALL_MICS ?? '1@48000 2@44100 4@48000').split(' ').map((shape) => {
  const [channels, rate] = shape.split('@').map(Number);
  if (!Number.isInteger(channels) || !Number.isInteger(rate)) throw new Error(`CALL_MICS: "${shape}" is not channels@rate`);
  return { channels, rate };
});
const ROUTES = ENGINES.flatMap((engine) => [
  ...MICS.map((mic) => [engine, 'on', mic]),
  ...(engine === 'chromium' ? [[engine, 'off', MICS[0]]] : []),
]);

function problems({ probe, sent, received, seconds }) {
  if (!probe.supported) return [`calls are refused here: ${probe.reason}`];
  return [
    received.audioPeak < MIN_AUDIO_PEAK && `no sound arrived (peak ${received.audioPeak.toFixed(3)})`,
    received.beeps < MIN_BEEPS && `${received.beeps} of ${seconds} beeps were heard`,
    received.flashes === 0 && 'no flash was seen',
    received.frames < MIN_FPS * seconds && `${received.frames} pictures arrived in ${seconds} s`,
    sent.video > MAX_SENT_FPS * seconds && `${sent.video} pictures were sent in ${seconds} s`,
  ].filter(Boolean);
}

async function measure(origin, engine, transforms, mic) {
  const browser = await playwright[engine].launch();
  try {
    const page = await browser.newPage();
    const codec = process.env.CALL_CODEC === undefined ? '' : `&codec=${process.env.CALL_CODEC}`;
    await page.goto(`${origin}/?seconds=${SECONDS}&transforms=${transforms}&channels=${mic.channels}&rate=${mic.rate}${codec}`);
    await page.click('#start');
    await page.waitForFunction(() => window.callMedia !== undefined, undefined, { timeout: 60_000 });
    const outcome = await page.evaluate(() => window.callMedia);
    if (outcome.error !== undefined) throw new Error(outcome.error);
    return outcome.result;
  } finally {
    await browser.close();
  }
}

const harness = await serveHarness(join(dirname(fileURLToPath(import.meta.url)), 'lib/call-harness'));
let failed = false;
try {
  for (const [engine, transforms, mic] of ROUTES) {
    const name = `${engine}${transforms === 'off' ? ' without track transforms' : ''}, mic ${mic.channels} ch @ ${mic.rate} Hz`;
    const result = await measure(harness.origin, engine, transforms, mic);
    const wrong = problems(result);
    failed ||= wrong.length > 0;
    console.log(`${wrong.length === 0 ? 'ok  ' : 'FAIL'} ${name}: ${JSON.stringify({ codec: result.codec, sent: result.sent, received: result.received, delay: result.delay })}`);
    for (const line of wrong) console.log(`       ${line}`);
  }
} finally {
  await harness.close();
}
process.exit(failed ? 1 : 0);
