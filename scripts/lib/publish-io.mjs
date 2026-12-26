/**
 * cargo and crates.io for the publish check (scripts/monorepo-export.mjs). Read only: it packages
 * crates locally and compares them with what the registry serves. It has no token and no upload.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';

const AGENT = { 'User-Agent': 'citadel-workspace monorepo-export (https://github.com/Avarok-Cybersecurity/citadel-workspace)' };
const NOT_CONTENT = new Set(['Cargo.lock', '.cargo_vcs_info.json']);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Where crates.io's sparse index keeps a crate. */
export function indexPath(name) {
  const n = name.toLowerCase();
  if (n.length <= 2) return `${n.length}/${n}`;
  return n.length === 3 ? `3/${n[0]}/${n}` : `${n.slice(0, 2)}/${n.slice(2, 4)}/${n}`;
}

/** An index file as version -> checksum, yanked versions included. */
export function parseIndex(text) {
  return new Map(text.split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((v) => [v.vers, v.cksum]));
}

async function get(url) {
  const res = await fetch(url, { headers: AGENT });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Every version crates.io has of `name`, with its checksum; empty when the name is unused. */
export async function publishedVersions(name) {
  const body = await get(`https://index.crates.io/${indexPath(name)}`);
  return body === null ? new Map() : parseIndex(body.toString('utf8'));
}

export function verifiedArchive(bytes, checksum, what) {
  if (sha256(bytes) !== checksum) throw new Error(`${what}: the download does not match the checksum in the index`);
  return bytes;
}

export async function publishedCrate(name, version, checksum) {
  const bytes = await get(`https://static.crates.io/crates/${name}/${name}-${version}.crate`);
  if (bytes === null) throw new Error(`crates.io lists ${name} ${version} and does not serve it`);
  return verifiedArchive(bytes, checksum, `${name} ${version}`);
}

/** A .crate archive as path -> sha256, without what changes when the code does not. */
export function crateContents(bytes) {
  const dir = mkdtempSync(join(tmpdir(), 'crate-'));
  try {
    writeFileSync(join(dir, 'archive'), bytes);
    execFileSync('tar', ['-xzf', join(dir, 'archive'), '-C', dir]);
    rmSync(join(dir, 'archive'));
    const [top] = readdirSync(dir);
    const files = readdirSync(join(dir, top), { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
    return new Map(files.map((e) => join(e.parentPath ?? e.path, e.name)).map((p) => [relative(join(dir, top), p), sha256(readFileSync(p))]).filter(([p]) => !NOT_CONTENT.has(p)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const sameContents = (a, b) => a.size === b.size && [...a].every(([path, sum]) => b.get(path) === sum);

const cargo = (dir, args, stdio) => execFileSync('cargo', args, { cwd: dir, stdio, maxBuffer: 1 << 30 });

export const metadataOf = (dir) => JSON.parse(cargo(dir, ['metadata', '--locked', '--format-version', '1'], ['ignore', 'pipe', 'inherit']));

/**
 * Packages every publishable crate as an upload would, siblings resolved from each other, and
 * returns each one's .crate. `verify` also builds each from its package alone, where the
 * workspace's [patch] does not apply: what a crates.io user compiles.
 */
export function packageCrates(dir, crates, { verify, targetDir }) {
  const skipped = crates.filter((c) => !c.publishable).flatMap((c) => ['--exclude', c.name]);
  cargo(dir, ['package', '--workspace', '--locked', ...skipped, ...(verify ? [] : ['--no-verify']), '--target-dir', targetDir], ['ignore', 'inherit', 'inherit']);
  return new Map(crates.filter((c) => c.publishable).map((c) => [c.name, readFileSync(join(targetDir, 'package', `${c.name}-${c.version}.crate`))]));
}
