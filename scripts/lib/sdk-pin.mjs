/**
 * Re-pinning the SDK (Citadel-Protocol) across the stack, as a parent PR that moves the pin would:
 * every manifest's git rev, then each lockfile refreshed so that only the SDK's own lines move.
 * Pure: the stack check (scripts/stack-check-pin-sdk.mjs) does the reading and writing.
 */
import { packages } from './lock-closure.mjs';

export const SDK_GIT = 'https://github.com/Avarok-Cybersecurity/Citadel-Protocol';
const SDK_LINE = /git\s*=\s*"https:\/\/github\.com\/Avarok-Cybersecurity\/Citadel-Protocol"/;
const REV = /(\brev\s*=\s*")([0-9a-f]+)(")/;

/**
 * `text` with every SDK git dependency's rev set to `sha`, cut to the length that pin already has
 * (a short rev stays as short as the repository writes it). Throws on a pin it cannot read.
 * @param {string} text a Cargo manifest @param {string} sha the full 40-character commit
 * @returns {{ text: string, changed: number }}
 */
export function repinManifest(text, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`the SDK commit must be 40 lowercase hex characters, not '${sha}'`);
  let changed = 0;
  const lines = text.split('\n').map((line) => {
    if (/^\s*#/.test(line) || !SDK_LINE.test(line)) return line;
    const rev = REV.exec(line);
    if (!rev) throw new Error(`an SDK dependency with no rev: ${line.trim()}`);
    if (rev[2].length < 7) throw new Error(`an SDK rev too short to name one commit: ${line.trim()}`);
    const next = sha.slice(0, rev[2].length);
    if (next !== rev[2]) changed += 1;
    return line.replace(REV, `$1${next}$3`);
  });
  return { text: lines.join('\n'), changed };
}

const fromSdk = (p) => p.source.startsWith(`git+${SDK_GIT}?`);
const key = (p) => `${p.name} ${p.version} ${p.source.replace(/#.*$/, '')}`;
const same = (a, b) => a.checksum === b.checksum && a.source === b.source
  && a.dependencies.join('\n') === b.dependencies.join('\n');

/**
 * What a refresh changed in a lockfile beyond the SDK's own packages.
 * `moved`: a published package from elsewhere rewritten or moved to another version (the refresh
 *   is wrong); the stack's own path packages may change, as the agent commit asked for moved them;
 * `added`, `dropped`: crates the new SDK newly needs or no longer needs (expected, and listed).
 * @param {string} before @param {string} after the lockfile's text before and after
 */
export function lockChanges(before, after) {
  const was = new Map(packages(before).filter((p) => !fromSdk(p)).map((p) => [key(p), p]));
  const now = new Map(packages(after).filter((p) => !fromSdk(p)).map((p) => [key(p), p]));
  const gone = [...was.keys()].filter((k) => !now.has(k));
  const added = [...now.keys()].filter((k) => !was.has(k));
  const addedNames = new Set(added.map((k) => now.get(k).name));
  const moved = [];
  for (const k of gone) {
    const name = was.get(k).name;
    if (addedNames.has(name)) moved.push(`${k} moved to ${added.filter((a) => now.get(a).name === name).join(', ')}`);
  }
  // A crate of this stack (a path package, no source) may gain dependencies: its source moved too.
  // A published crate's dependency list cannot change because the SDK moved.
  for (const [k, p] of was) if (p.source && now.has(k) && !same(p, now.get(k))) moved.push(`${k} changed its dependencies or checksum`);
  const dropped = gone.filter((k) => !addedNames.has(was.get(k).name));
  return { moved, added: added.filter((k) => !gone.some((g) => was.get(g).name === now.get(k).name)), dropped };
}
