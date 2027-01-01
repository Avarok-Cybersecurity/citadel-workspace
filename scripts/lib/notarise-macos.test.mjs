import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// The real script runs; only Apple's tools and the clock are stand-ins, found first on PATH. Apple
// cannot be asked for a lost connection or a refusal on demand.
const SCRIPT = fileURLToPath(new URL('../notarise-macos.sh', import.meta.url));
const ID = '2efe2717-52ef-43a5-96dc-0797e4ca1041';
const received = `Submission ID received\n  id: ${ID}\n`;
const offline = (code) => `Conducting pre-submission checks for a.dmg and initiating connection to the Apple notary service...
Error: HTTPError(statusCode: nil, error: Error Domain=NSURLErrorDomain Code=${code} "The network connection was lost." UserInfo={_kCFStreamErrorCodeKey=50})`;
const ended = (status) => `Processing complete\n  id: ${ID}\n  status: ${status}\n`;
const accepted = { out: received + ended('Accepted'), rc: 0 };
const down = (code = -1009) => ({ out: offline(code), rc: 1 });

const XCRUN = `#!/usr/bin/env bash
echo "$1 $2 $3" >> "$FAKE/calls"
[ "$1" = notarytool ] || exit 0
[ "$2" = log ] && { echo "the log of $3"; exit 0; }
n=$(( $(cat "$FAKE/n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE/n"
[ -f "$FAKE/$n.out" ] || { echo "unexpected call $n: $*"; exit 99; }
cat "$FAKE/$n.out"; exit "$(cat "$FAKE/$n.rc")"
`;

/** Runs the script against Apple's answers in order; says what was asked of Apple and the pauses. */
function notarise(t, answers) {
  const dir = mkdtempSync(path.join(tmpdir(), 'notarise-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  const tool = (name, body) => {
    writeFileSync(path.join(bin, name), body);
    chmodSync(path.join(bin, name), 0o755);
  };
  tool('xcrun', XCRUN);
  tool('codesign', '#!/usr/bin/env bash\nexit 0\n');
  tool('sleep', '#!/usr/bin/env bash\necho "$1" >> "$FAKE/pauses"\n');
  answers.forEach(({ out, rc }, i) => {
    writeFileSync(path.join(dir, `${i + 1}.out`), out);
    writeFileSync(path.join(dir, `${i + 1}.rc`), String(rc));
  });
  const artefact = path.join(dir, 'a.dmg');
  writeFileSync(artefact, 'an image');
  const run = spawnSync('bash', [SCRIPT, artefact], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`, FAKE: dir, TMPDIR: dir,
      NOTARY_KEY_ID: 'k', NOTARY_ISSUER_ID: 'i', NOTARY_KEY_P8_BASE64: 'a2V5',
    },
  });
  const lines = (name) => {
    const file = path.join(dir, name);
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];
  };
  const asked = lines('calls').filter((l) => l.startsWith('notarytool')).map((l) => l.split(' ').slice(1));
  return {
    rc: run.status, said: run.stdout + run.stderr, pauses: lines('pauses').map(Number),
    verbs: asked.map(([verb]) => verb), asked, stapled: lines('calls').some((l) => l.startsWith('stapler staple')),
  };
}

test('an accepted submission is sent once and stapled', (t) => {
  const r = notarise(t, [accepted]);
  assert.equal(r.rc, 0, r.said);
  assert.deepEqual(r.verbs, ['submit']);
  assert.ok(r.stapled);
});

for (const code of [-1009, -1001, -1005]) {
  test(`a submission that never reached Apple (${code}) is sent again`, (t) => {
    const r = notarise(t, [down(code), accepted]);
    assert.equal(r.rc, 0, r.said);
    assert.deepEqual(r.verbs, ['submit', 'submit']);
    assert.ok(r.stapled);
  });
}

test('the tries are few, their pauses grow, and the last failure is the script\'s', (t) => {
  const r = notarise(t, Array.from({ length: 20 }, () => down()));
  assert.equal(r.rc, 1, r.said);
  assert.ok(r.verbs.length >= 3 && r.verbs.length <= 6, r.verbs.join());
  assert.equal(r.pauses.length, r.verbs.length - 1);
  assert.ok(r.pauses.every((p, i) => i === 0 || p > r.pauses[i - 1]), r.pauses.join());
  assert.ok(!r.stapled);
});

for (const status of ['Invalid', 'Rejected']) {
  test(`${status} from Apple fails at once, with Apple's log`, (t) => {
    const r = notarise(t, [{ out: received + ended(status), rc: 0 }, accepted]);
    assert.equal(r.rc, 1, r.said);
    assert.deepEqual(r.verbs, ['submit', 'log']);
    assert.match(r.said, new RegExp(`the log of ${ID}`));
    assert.deepEqual(r.pauses, []);
  });
}

test('a refusal with no submission id fails at once', (t) => {
  const r = notarise(t, [{ out: 'Error: HTTP status code: 401. Unauthorized.', rc: 1 }, accepted]);
  assert.equal(r.rc, 1, r.said);
  assert.deepEqual(r.verbs, ['submit']);
});

test('a connection lost after the id is waited for, never sent again', (t) => {
  const r = notarise(t, [{ out: received + offline(-1005), rc: 1 }, { out: ended('Accepted'), rc: 0 }]);
  assert.equal(r.rc, 0, r.said);
  assert.deepEqual(r.asked, [['submit', r.asked[0][1]], ['wait', ID]]);
  assert.ok(r.stapled);
});

test('a connection lost while waiting for the id waits for the same id again', (t) => {
  const r = notarise(t, [{ out: received + offline(-1005), rc: 1 }, down(), { out: ended('Accepted'), rc: 0 }]);
  assert.equal(r.rc, 0, r.said);
  assert.deepEqual(r.verbs, ['submit', 'wait', 'wait']);
});

test('Invalid after such a wait fails at once', (t) => {
  const r = notarise(t, [{ out: received + offline(-1005), rc: 1 }, { out: ended('Invalid'), rc: 0 }, accepted]);
  assert.equal(r.rc, 1, r.said);
  assert.deepEqual(r.verbs, ['submit', 'wait', 'log']);
});

test('a wait that runs out of time is not a lost connection', (t) => {
  const r = notarise(t, [{ out: `${received}Timeout of 30m was reached.`, rc: 124 }, accepted]);
  assert.equal(r.rc, 1, r.said);
  assert.deepEqual(r.verbs, ['submit', 'log']);
});
