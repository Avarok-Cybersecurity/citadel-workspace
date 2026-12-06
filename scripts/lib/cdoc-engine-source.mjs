/**
 * The I/O behind scripts/build-cdoc-engine.mjs: citadel-docs's source at one commit, its CI
 * artifact for that commit, and a build of it with its own recipe (scripts/build-wasm.sh, which
 * pins the tools and maps every absolute path, so the same commit builds the same bytes anywhere).
 *
 * Everything lives under target/cdoc-engine/ of this checkout: the source at `citadel-docs/`
 * (CI may check it out there first; it is fetched only when it is not at the commit), the cargo
 * target at `cargo/`, a build or a download in a fresh temporary directory.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const DOCS_REPO = 'Avarok-Cybersecurity/citadel-docs';
/** The citadel-docs CI artifact the engine is vendored from (its ci.yml, job `wasm`). */
const ARTIFACT = 'cdoc-wasm';

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 256 * 1024 * 1024, ...opts });
  if (r.error) throw new Error(`${cmd}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status ?? r.signal}`);
  return r.stdout;
}

export const isCommit = (s) => /^[0-9a-f]{40}$/.test(s ?? '');

/** The source tree at `commit`, under `work`, clean. Returns its path. */
export function sourceAt(work, commit) {
  const dir = join(work, 'citadel-docs');
  const git = (...args) => run('git', ['-C', dir, ...args]).trim();
  if (!existsSync(join(dir, '.git'))) {
    mkdirSync(dir, { recursive: true });
    git('init', '-q');
    git('remote', 'add', 'origin', `https://github.com/${DOCS_REPO}.git`);
  }
  // A checkout just made has no HEAD at all: that, too, is not at the commit.
  const head = spawnSync('git', ['-C', dir, 'rev-parse', '--verify', '-q', 'HEAD^{commit}'], { encoding: 'utf8' }).stdout.trim();
  if (head !== commit || git('status', '--porcelain') !== '') {
    console.log(`Fetching citadel-docs ${commit}`);
    git('fetch', '-q', '--depth', '1', 'origin', commit);
    git('checkout', '-q', '--detach', '--force', commit);
    git('clean', '-q', '-fdx');
  }
  return dir;
}

/** A reader over one directory, for vendoredEngine's `read`. */
export const reader = (dir) => (file) => readFileSync(join(dir, file));

const RECIPE_OWNS = new Set(['RUSTFLAGS', 'CARGO_ENCODED_RUSTFLAGS', 'RUSTUP_TOOLCHAIN']);

/**
 * Builds `source` with its own scripts/build-wasm.sh into a fresh directory and hands it to `use`.
 * The recipe takes its flags and compiler from the checkout: an inherited RUSTFLAGS,
 * CARGO_ENCODED_RUSTFLAGS or RUSTUP_TOOLCHAIN would replace them, so they are not passed on.
 */
export function withBuild(work, source, use) {
  const out = mkdtempSync(join(tmpdir(), 'cdoc-engine-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !RECIPE_OWNS.has(name)));
  try {
    run(join(source, 'scripts', 'build-wasm.sh'), [out], {
      cwd: source,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...env, CARGO_TARGET_DIR: join(work, 'cargo') },
    });
    return use(out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/**
 * citadel-docs CI's `cdoc-wasm` artifact for `commit` (the newest unexpired one), unpacked into a
 * fresh directory and handed to `use`. Read with the gh CLI's own credentials.
 */
export function withCiArtifact(commit, use) {
  const listed = JSON.parse(run('gh', ['api', '--paginate', '--slurp', `repos/${DOCS_REPO}/actions/artifacts?name=${ARTIFACT}&per_page=100`]));
  const found = listed.flatMap((page) => page.artifacts)
    .filter((a) => !a.expired && a.workflow_run?.head_sha === commit)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!found) {
    throw new Error(`citadel-docs CI has no unexpired ${ARTIFACT} artifact for ${commit}: run its CI for that commit ` +
      `(gh workflow run ci.yml -R ${DOCS_REPO} --ref <branch at ${commit}>) and try again`);
  }
  const out = mkdtempSync(join(tmpdir(), 'cdoc-engine-'));
  try {
    const zip = join(out, 'artifact.zip');
    writeFileSync(zip, run('gh', ['api', `repos/${DOCS_REPO}/actions/artifacts/${found.id}/zip`], { encoding: 'buffer' }));
    const files = join(out, 'files');
    run('unzip', ['-q', zip, '-d', files]);
    console.log(`citadel-docs CI artifact ${found.id} (run ${found.workflow_run.id}) for ${commit}`);
    return use(files);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
