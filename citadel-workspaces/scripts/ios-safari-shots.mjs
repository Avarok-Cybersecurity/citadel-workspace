#!/usr/bin/env node
/**
 * Photographs pages in real Safari on an iOS simulator. For what no other engine here can answer:
 * Playwright's WebKit is not Safari (it does not paint backdrop-filter into a screenshot at all),
 * and a phone audit should be looking at the browser people hold.
 *
 *   node scripts/ios-safari-shots.mjs --device "iPhone 17 Pro" --out ./shots home=http://127.0.0.1:5291/ chat=http://127.0.0.1:5291/chat
 *
 * Each `name=url` is opened in Safari, given --wait seconds (default 8) to load and settle, and
 * captured to <out>/<name>.png: the whole screen, Safari's own bars included. The simulator shares
 * this Mac's network, so a server on 127.0.0.1 here is 127.0.0.1 there. It is booted if it is not
 * running, and shut down afterwards unless it was already running or --keep is given.
 *
 * Only `xcrun simctl`: nothing is typed, nothing is tapped, no setting is changed and nobody is
 * signed in to anything. A page that needs a state to photograph has to reach it from its URL; the
 * polish harness does that with ?open= and ?layer= (lib/harness-probe.ts).
 *
 * To tap, type or raise the keyboard, use ios-safari-drive.mjs. Start this from a process that is not
 * also the page's server (see explainUnreachable in lib/ios-plan.mjs): it refuses to boot otherwise.
 *
 * Needs Xcode with an iOS simulator runtime. `xcrun simctl list devices available` names the devices.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { findDevice, requireReachable, simctl, sleep, withSimulator } from './lib/ios-sim.mjs';

function parse(argv) {
  const options = { device: null, runtime: null, out: null, wait: 8, keep: false, shots: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--device') options.device = argv[++i];
    else if (arg === '--runtime') options.runtime = argv[++i];
    else if (arg === '--out') options.out = argv[++i];
    else if (arg === '--wait') options.wait = Number(argv[++i]);
    else if (arg === '--keep') options.keep = true;
    else if (/^[\w.-]+=https?:\/\//.test(arg)) options.shots.push({ name: arg.slice(0, arg.indexOf('=')), url: arg.slice(arg.indexOf('=') + 1) });
    else throw new Error(`not understood: ${arg}`);
  }
  if (options.device === null || options.out === null || options.shots.length === 0 || !Number.isFinite(options.wait)) {
    throw new Error('usage: ios-safari-shots.mjs --device "<name>" [--runtime "iOS 27.0"] --out <dir> [--wait <seconds>] [--keep] <name>=<url> ...');
  }
  return options;
}

const options = parse(process.argv.slice(2));
const device = findDevice(options.device, options.runtime);
const out = resolve(options.out);
mkdirSync(out, { recursive: true });
await requireReachable(options.shots.map((shot) => shot.url));
await withSimulator(device, options.keep, async () => {
  for (const { name, url } of options.shots) {
    simctl('openurl', device.udid, url);
    await sleep(options.wait);
    const file = join(out, `${name}.png`);
    simctl('io', device.udid, 'screenshot', '--type=png', file);
    console.log(`  ${file}`);
  }
});
