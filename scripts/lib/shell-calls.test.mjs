/**
 * check-shell-calls-defined-functions.mjs: which words of a shell script are commands, and which
 * calls nothing defines. Pure: scripts are handed in as text.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { callsIn, closureOf, commandWords, sourcedBy, undefinedCalls } from '../check-shell-calls-defined-functions.mjs';

const names = (text) => callsIn(text).map((call) => call.name);
const judge = (files) => undefinedCalls(Object.keys(files), (file) => files[file] ?? null, (named) => {
  const parts = named.split('/');
  for (let from = 0; from < parts.length; from += 1) {
    const tail = parts.slice(from).join('/');
    const found = Object.keys(files).find((path) => path === tail || path.endsWith(`/${tail}`));
    if (found !== undefined) return found;
  }
  return null;
});

test('a call is found wherever a command may stand', () => {
  assert.deepEqual(names('stamp_pkg a\nif write_stamp > out; then\n  echo ok\nfi\nx=$(read_ids "$list") || give_up\n! is_ready && wait_more; { clean_up; }\n'),
    ['stamp_pkg', 'write_stamp', 'read_ids', 'give_up', 'is_ready', 'wait_more', 'clean_up']);
  assert.deepEqual(callsIn('a\n\nstamp_pkg\n').map((call) => call.line), [3]);
});

test('a word that is not a command is not a call', () => {
  assert.deepEqual(names([
    'master_pw=$(grep x .env)',
    'master_pw="${master_pw#"${master_pw%%[![:space:]]*}"}"   # trim leading_ws',
    'FILES=(',
    '    wasm_agent.js   # the glue_code',
    '    wasm_agent_bg.wasm',
    ')',
    'echo "swap_used=$((swap_total - swap_free))M"',
    "echo 'not_a_call here'",
    'local list_path out_dir',
    'case "$arch" in',
    '  x86_64|amd_64) DEB_ARCH=amd64; AI_ARCH=x86_64 ;;',
    '  arm_64) AI_ARCH=aarch64 ;;',
    'esac',
    'cat <<EOF',
    'not_a_call in a here-document',
    'EOF',
    'define_me() { :; }',
  ].join('\n')), []);
});

test('a word inside $(...) is a call even inside a quoted string', () => {
  assert.deepEqual(names('echo "ids: $(read_ids list)"\n'), ['read_ids']);
});

test('a script is judged with what it sources, by the tail of a path built from variables', () => {
  assert.deepEqual(sourcedBy('source "$WORKSPACE_ROOT/scripts/lib/wasm-pkg.sh"\n. "$(dirname "${BASH_SOURCE[0]}")/lib/origin.sh"\n'),
    ['WORKSPACE_ROOT/scripts/lib/wasm-pkg.sh', 'lib/origin.sh']);
  const files = {
    'sync.sh': 'source "$WORKSPACE_ROOT/scripts/lib/wasm-pkg.sh"\nsource_stamp list > out\n',
    'scripts/lib/wasm-pkg.sh': 'source_stamp() { echo ids; }\n',
  };
  assert.deepEqual(closureOf('sync.sh', (file) => files[file] ?? null, (named) => (named.endsWith('scripts/lib/wasm-pkg.sh') ? 'scripts/lib/wasm-pkg.sh' : null)),
    ['sync.sh', 'scripts/lib/wasm-pkg.sh']);
  assert.deepEqual(judge(files), []);
});

test('a call by a name nothing has is found, with its file and line', () => {
  assert.deepEqual(judge({
    'sync.sh': 'source "$WORKSPACE_ROOT/scripts/lib/wasm-pkg.sh"\n\nif wasm_source_stamp > out; then echo ok; fi\n',
    'scripts/lib/wasm-pkg.sh': 'source_stamp() { echo ids; }\n',
  }), [{ file: 'sync.sh', name: 'wasm_source_stamp', line: 3 }]);
});

test('a library calls what its sourcer brought in, and is not judged alone', () => {
  assert.deepEqual(judge({
    'build.sh': 'source lib/a.sh\nsource lib/b.sh\ncommit_pkg\n',
    'lib/a.sh': 'source_stamp() { :; }\n',
    'lib/b.sh': 'commit_pkg() { source_stamp list; }\n',
  }), []);
  // The same library, with a sourcer that did not bring it in.
  assert.deepEqual(judge({
    'build.sh': 'source lib/b.sh\ncommit_pkg\n',
    'lib/b.sh': 'commit_pkg() { source_stamp list; }\n',
  }), [{ file: 'lib/b.sh', name: 'source_stamp', line: 1 }]);
});

test('commands that are not spelled like a function are left alone', () => {
  assert.deepEqual(names('git status\nwasm-pack build\nnode x.mjs\n'), []);
  assert.deepEqual(commandWords('git status\n').map((word) => word.name), ['git']);
});
