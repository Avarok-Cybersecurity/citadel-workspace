/**
 * The iOS simulator, as the scripts here use it: only `xcrun simctl`, `xcodebuild` and `defaults`,
 * with what Xcode installed. Nothing is downloaded, no system setting is changed, nobody is signed in.
 * What is decided from the answers is in ios-plan.mjs.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { explainUnreachable, pickDevice } from './ios-plan.mjs';

export const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
export const sleep = (seconds) => new Promise((done) => { setTimeout(done, seconds * 1000); });

export function findDevice(name, runtime) {
  return pickDevice(JSON.parse(simctl('list', 'devices', 'available', '-j')).devices, name, runtime);
}

/** Asks for the page from this Mac, which is the network the simulator is on. */
async function probe(url, seconds) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), seconds * 1000);
  try {
    const response = await fetch(url, { signal: abort.signal, redirect: 'follow' });
    if (!response.ok) return { kind: 'status', status: response.status };
    return (await response.text()).trim() === '' ? { kind: 'empty' } : { kind: 'ok' };
  } catch (error) {
    if (abort.signal.aborted) return { kind: 'silent', detail: `${seconds} s` };
    return { kind: 'refused', detail: String(error?.cause?.code ?? error) };
  } finally {
    clearTimeout(timer);
  }
}

/** Throws, before any simulator is booted, when a page could only come up blank. */
export async function requireReachable(urls, seconds = 8) {
  const origins = new Map();
  for (const url of urls) if (!origins.has(new URL(url).origin)) origins.set(new URL(url).origin, url);
  for (const url of origins.values()) {
    const why = explainUnreachable(url, await probe(url, seconds));
    if (why !== null) throw new Error(why);
  }
}

const SIMULATOR_APP = 'com.apple.iphonesimulator';
const PREFERENCES = 'DevicePreferences';
const HARDWARE_KEYBOARD = 'ConnectHardwareKeyboard';

function devicePreferences() {
  try {
    return JSON.parse(execFileSync('/bin/sh', ['-c', `defaults export ${SIMULATOR_APP} - | plutil -extract ${PREFERENCES} json -o - -`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return null; // the Simulator app has never stored anything per device, or stores something JSON cannot hold
  }
}

/** Rewrites the Simulator app's per-simulator preferences with one edit made to its own copy of them. */
function editDevicePreferences(edit) {
  execFileSync('/bin/sh', ['-ec', `f=$(mktemp); defaults export ${SIMULATOR_APP} "$f"; ${edit}; v=$(plutil -extract ${PREFERENCES} xml1 -o - "$f"); rm -f "$f"; defaults write ${SIMULATOR_APP} ${PREFERENCES} "$v"`], { stdio: 'ignore' });
}

/**
 * The Simulator app, when its window has the Mac's attention, connects the Mac's keyboard to the
 * simulator, and iOS then shows no software keyboard. That is one preference of the Simulator app,
 * kept per simulator; it is turned off here and the returned function puts back what was there.
 * A simulator booted by simctl with no Simulator window has no hardware keyboard either way.
 */
export function useSoftwareKeyboard(udid) {
  const all = devicePreferences();
  const mine = all?.[udid];
  const before = mine?.[HARDWARE_KEYBOARD];
  if (before === false) return () => {};
  const entry = `${PREFERENCES}.${udid}`;
  const key = `${entry}.${HARDWARE_KEYBOARD}`;
  const make = [all === null ? `plutil -replace ${PREFERENCES} -dictionary "$f"` : '', mine === undefined ? `plutil -replace ${entry} -dictionary "$f"` : ''].filter((line) => line !== '');
  editDevicePreferences([...make, `plutil -replace ${key} -bool NO "$f"`].join('; '));
  return () => {
    if (mine === undefined) editDevicePreferences(`plutil -remove ${entry} "$f"`);
    else if (before === undefined) editDevicePreferences(`plutil -remove ${key} "$f"`);
    else editDevicePreferences(`plutil -replace ${key} -bool YES "$f"`);
  };
}

/**
 * Safari as a person finds it: closed, with no tabs kept from earlier runs. Every `open` is a new tab,
 * and a second tab gives a landscape phone a tab strip that takes about 40 points from the page.
 * Only Safari's own list of open tabs inside the simulator is removed.
 */
export function forgetSafariTabs(udid) {
  try { simctl('terminate', udid, 'com.apple.mobilesafari'); } catch { /* it was not running */ }
  const data = simctl('get_app_container', udid, 'com.apple.mobilesafari', 'data').trim();
  // iOS 18 keeps the list in Safari's own container, iOS 27 in the simulated device's Library.
  for (const folder of [join(data, 'Library', 'Safari'), join(data.split('/data/Containers/')[0], 'data', 'Library', 'Safari')]) {
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder)) {
      if (/^(SafariTabs|BrowserState)\.db/.test(name)) rmSync(join(folder, name), { force: true });
    }
  }
}

/** Boots the simulator if it is not running, and shuts it down afterwards unless it was, or `keep`. */
export async function withSimulator(device, keep, work) {
  const wasRunning = device.state === 'Booted';
  if (!wasRunning) simctl('boot', device.udid);
  simctl('bootstatus', device.udid, '-b');
  console.log(`${device.name} (${device.runtime}, ${device.udid})${wasRunning ? ', already running' : ', booted'}`);
  try {
    return await work();
  } finally {
    if (!wasRunning && !keep) { simctl('shutdown', device.udid); console.log('  shut down'); }
  }
}
