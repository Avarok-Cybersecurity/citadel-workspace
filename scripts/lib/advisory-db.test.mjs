import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { databasePath } from './advisory-db.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const log = (message) => JSON.stringify({ fields: { level: 'ERROR', message }, type: 'log' });
// As cargo deny 0.19 prints it with no link.
const NO_LINK = log('failed to fetch advisory database https://github.com/rustsec/advisory-db: failed to prepare fetch: An IO error occurred when talking to the server: error sending request for url (https://github.com/RustSec/advisory-db/info/refs?service=git-upload-pack)');
const ADVISORY = JSON.stringify({ type: 'diagnostic', fields: { severity: 'error', code: 'vulnerability', message: 'a real advisory', graphs: [] } });

/** The real gate, over a cargo whose fetch fails with `fetchError`; `days`: the age of the copy in its home, null for none. */
function gate({ fetchError = NO_LINK, days = null, ci = null, finding = false }) {
  const base = mkdtempSync(join(tmpdir(), 'advisory-db-'));
  try {
    mkdirSync(join(base, 'bin'));
    const cargo = join(base, 'bin/cargo');
    writeFileSync(cargo, `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes('--version')) process.exit(0);
const offline = args.includes('--disable-fetch');
require('node:fs').appendFileSync(${JSON.stringify(join(base, 'calls'))}, (offline ? 'copy' : 'fetch') + '\\n');
if (!offline) { console.error(${JSON.stringify(fetchError)}); process.exit(1); }
if (${finding}) { console.error(${JSON.stringify(ADVISORY)}); process.exit(1); }
`);
    chmodSync(cargo, 0o755);
    if (days !== null) {
      const git = join(base, '.cargo/advisory-dbs/advisory-db-1/.git');
      mkdirSync(git, { recursive: true });
      writeFileSync(join(git, 'FETCH_HEAD'), '');
      const at = Date.now() / 1000 - days * 24 * 3600;
      utimesSync(join(git, 'FETCH_HEAD'), at, at);
    }
    const env = { ...process.env, HOME: base, PATH: `${join(base, 'bin')}${delimiter}${process.env.PATH}` };
    delete env.CI;
    if (ci !== null) env.CI = ci;
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(ROOT, 'scripts/check-cargo-deny.mjs')], { env, encoding: 'utf8' });
    const calls = existsSync(join(base, 'calls')) ? readFileSync(join(base, 'calls'), 'utf8').trim().split('\n') : [];
    return { status, stdout, stderr, fetches: calls.filter((c) => c === 'fetch').length, copies: calls.filter((c) => c === 'copy').length };
  } finally { rmSync(base, { recursive: true, force: true }); }
}

test('with no link, a copy fetched this week judges every lock, and the run says how old it is', () => {
  const { status, stdout, stderr, fetches, copies } = gate({ days: 6.5 });
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^couldn't reach the advisory database: judging by the copy on this machine, fetched 6\.5 days ago$/m);
  assert.equal(fetches, 1);
  assert.ok(copies > 1);
});

test('an older copy, or none, fails for the link and names no finding', () => {
  for (const [days, why] of [[7.5, /couldn't reach the advisory database, and the copy on this machine is 7\.5 days old/], [null, /couldn't reach the advisory database, and there is no copy/]]) {
    const { status, stderr, copies } = gate({ days });
    assert.equal(status, 1);
    assert.match(stderr, why);
    assert.doesNotMatch(stderr, /problem\(s\)/);
    assert.equal(copies, 0);
  }
});

test('CI never judges by a copy, however fresh', () => {
  const { status, stderr, copies } = gate({ days: 0, ci: 'true' });
  assert.equal(status, 1);
  assert.match(stderr, /couldn't reach the advisory database; CI judges only by a fresh one/);
  assert.equal(copies, 0);
});

test('a fetch that failed for another reason is a failure, copy or not', () => {
  for (const fetchError of [log('failed to fetch advisory database https://github.com/rustsec/advisory-db: failed to acquire a lock: permission denied'), log('failed to load the config'), ADVISORY]) {
    const { status, stdout } = gate({ fetchError, days: 0 });
    assert.equal(status, 1);
    assert.doesNotMatch(stdout, /judging by the copy/);
  }
});

test('an advisory found by the copy still fails', () => {
  const { status, stderr } = gate({ days: 0, finding: true });
  assert.equal(status, 1);
  assert.match(stderr, /a real advisory/);
});

test('the database is where deny.toml says', () => {
  assert.equal(databasePath('a = 1\ndb-path = "~/.cargo/advisory-dbs"\n', '/h'), '/h/.cargo/advisory-dbs');
  assert.throws(() => databasePath('', '/h'), /db-path/);
});
