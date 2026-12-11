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
 * Needs Xcode with an iOS simulator runtime. `xcrun simctl list devices available` names the devices.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (seconds) => new Promise((done) => { setTimeout(done, seconds * 1000); });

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

/** The simulator with that name, on that runtime when one is given, else on the newest it exists for. */
function findDevice(name, runtime) {
  const { devices } = JSON.parse(simctl('list', 'devices', 'available', '-j'));
  const found = Object.entries(devices)
    .map(([key, list]) => ({ runtime: key.replace(/^.*SimRuntime\./, '').replace(/-/g, '.').replace(/^iOS\./, 'iOS '), list }))
    .filter((entry) => entry.runtime.startsWith('iOS') && (runtime === null || entry.runtime === runtime))
    .flatMap((entry) => entry.list.filter((d) => d.name === name).map((d) => ({ ...d, runtime: entry.runtime })))
    .sort((a, b) => parseFloat(b.runtime.slice(4)) - parseFloat(a.runtime.slice(4)));
  if (found.length === 0) throw new Error(`no available simulator named "${name}"${runtime === null ? '' : ` on ${runtime}`}; see: xcrun simctl list devices available`);
  return found[0];
}

const options = parse(process.argv.slice(2));
const device = findDevice(options.device, options.runtime);
const out = resolve(options.out);
mkdirSync(out, { recursive: true });
const wasRunning = device.state === 'Booted';
if (!wasRunning) simctl('boot', device.udid);
simctl('bootstatus', device.udid, '-b');
console.log(`${device.name} (${device.runtime}, ${device.udid})${wasRunning ? ', already running' : ', booted'}`);
try {
  for (const { name, url } of options.shots) {
    simctl('openurl', device.udid, url);
    await sleep(options.wait);
    const file = join(out, `${name}.png`);
    simctl('io', device.udid, 'screenshot', '--type=png', file);
    console.log(`  ${file}`);
  }
} finally {
  if (!wasRunning && !options.keep) { simctl('shutdown', device.udid); console.log('  shut down'); }
}
