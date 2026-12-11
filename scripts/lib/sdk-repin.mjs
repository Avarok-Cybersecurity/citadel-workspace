/**
 * Re-pinning the Citadel SDK to the agent's revision. Pure: scripts/repin-sdk-to-agent.mjs reads
 * and writes the files and runs cargo.
 *
 * The types-bump bot moved the agent pointer and nothing else. The agent's manifest named one SDK
 * revision, the parent's manifests another, and the agent's crates reach the parent through path
 * dependencies, so the parent Cargo.lock came out holding BOTH (two citadel_crypt, two
 * citadel_sdk, ... -- 17 crates), and every `--locked` workspace that reaches the SDK through
 * citadel-workspace-types (the codec, telemetry-read, coupon-admin) was left with a lock its
 * manifests no longer matched. PR #306 failed that way from 2026-11-22 until #353 re-pinned by hand.
 *
 * One revision, read from the agent, written into every parent manifest, and then required of
 * every lock: that is the whole contract, and `skew` below is how a run proves it kept it.
 */

/** The SDK's repository, as manifests and lock sources spell it. */
export const SDK_URL = 'https://github.com/Avarok-Cybersecurity/Citadel-Protocol';

const GIT = /\bgit\s*=\s*"([^"]+)"/;
const REV = /\brev\s*=\s*"([^"]+)"/;

const isSdk = (url) => url.replace(/\.git$/, '').replace(/\/$/, '') === SDK_URL;

/** Manifest lines that name the SDK repository, with their 1-based line numbers. */
function sdkLines(text) {
  return text
    .split('\n')
    .map((line, i) => ({ line, n: i + 1, url: line.replace(/#.*$/, '').match(GIT)?.[1] }))
    .filter((l) => l.url !== undefined && isSdk(l.url));
}

/**
 * Every SDK revision a manifest names. A line naming the SDK without `rev = "..."` (a branch, a
 * tag, a multi-line table) is an error: it cannot be re-pinned by a rewrite, and a `branch`
 * reference is exactly the kind of second revision this exists to prevent.
 */
export function manifestSdkRevs(text, file) {
  const revs = new Set();
  for (const { line, n } of sdkLines(text)) {
    const rev = line.match(REV)?.[1];
    if (!rev) throw new Error(`${file}:${n} names ${SDK_URL} without rev = "...": ${line.trim()}`);
    revs.add(rev);
  }
  return revs;
}

/** The one SDK revision the agent's manifest pins; anything else is the agent's own skew. */
export function agentSdkRev(text, file) {
  const revs = [...manifestSdkRevs(text, file)];
  if (revs.length !== 1) {
    throw new Error(
      `${file} must pin ${SDK_URL} to exactly one revision; found ${revs.length}: ${revs.join(', ') || 'none'}`,
    );
  }
  return revs[0];
}

/**
 * Every SDK revision `file` names other than `rev`, one line each; empty when it names only `rev`
 * (or no SDK at all). For a manifest no lock records, such as the server image's substitute root
 * manifest: cargo re-resolves the image's lock to whatever that manifest names, so `skew` over the
 * locks cannot see it.
 */
export function manifestSkew(text, rev, file) {
  return [...manifestSdkRevs(text, file)].filter((named) => named !== rev).map((named) => `${file} pins ${SDK_URL} at ${named}, not ${rev}`);
}

/** `text` with every SDK `rev = "..."` set to `rev`; other lines byte-for-byte unchanged. */
export function repinManifest(text, rev, file) {
  manifestSdkRevs(text, file);
  const sdk = new Set(sdkLines(text).map((l) => l.n));
  return text
    .split('\n')
    .map((line, i) => (sdk.has(i + 1) ? line.replace(REV, `rev = "${rev}"`) : line))
    .join('\n');
}

/** Every SDK-sourced package in a lock, as { name, commit } (commit: the full sha after `#`). */
export function lockSdkPins(text) {
  const pins = [];
  for (const block of text.split(/\n\[\[package\]\]\n/).slice(1)) {
    const name = block.match(/^name = "([^"]+)"/m)?.[1];
    const source = block.match(/^source = "git\+([^"]+)"/m)?.[1];
    if (!name || !source) continue;
    const hash = source.lastIndexOf('#');
    if (hash === -1 || !isSdk(source.slice(0, hash).replace(/\?.*$/, ''))) continue;
    pins.push({ name, commit: source.slice(hash + 1) });
  }
  return pins;
}

/** Whether a lock holds anything from the SDK repository. */
export const usesSdk = (text) => lockSdkPins(text).length > 0;

/**
 * Every SDK pin, across every lock, that is not `rev`. Empty means one revision everywhere.
 * @param {{ path: string, text: string }[]} locks
 * @returns {string[]} one line per stray pin
 */
export function skew(locks, rev) {
  if (!/^[0-9a-f]{7,40}$/.test(rev)) throw new Error(`not a commit: ${rev}`);
  const stray = [];
  for (const { path, text } of locks) {
    for (const { name, commit } of lockSdkPins(text)) {
      if (!commit.startsWith(rev)) stray.push(`${path}: ${name} at ${commit.slice(0, 8)}, not ${rev}`);
    }
  }
  return stray;
}
