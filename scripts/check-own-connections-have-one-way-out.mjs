/**
 * Every connection the agent or the SDK makes to a server, a relay or a peer goes through
 * `citadel_io::egress`, and so does every lookup of one's name.
 *
 * The agent can run a tunnel for the whole computer. What carries Citadel has to stay outside it,
 * the tunnel's own packets among them, and `egress` is where that is arranged: a socket made
 * anywhere else goes into the tunnel, or is refused by the firewall while the tunnel is on.
 *
 * Production code only. A file that opens a socket for another purpose is listed with how many
 * and why; the list is checked both ways.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..');
const SDK = 'citadel-protocol';
const AGENT = 'citadel-internal-service/citadel-internal-service/src';
const TREES = [
  ...['async_ip', 'citadel_io', 'citadel_wire', 'citadel_proto', 'citadel_sdk', 'citadel_user', 'netbeam'].map(
    (crate) => `${SDK}/${crate}/src`,
  ),
  AGENT,
  'citadel-workspace-internal-service/src',
];

const OPENS =
  /\b(?:\w*TcpStream::connect(?:_timeout)?|TcpSocket::new_v[46]|(?:\w*UdpSocket)::bind|lookup_host\(|Socket::new\(\s*(?:Domain|domain))/g;
/** The way out itself is asked by these names. */
const THROUGH = /(?:egress|rt)::lookup_host\(|fn lookup_host\(/g;

const ALLOWED = {
  [`${SDK}/citadel_io/src/egress.rs`]: [3, 'the way out itself'],
  [`${SDK}/citadel_io/src/egress_names.rs`]: [2, 'the way out itself, for names'],
  [`${SDK}/citadel_wire/src/standard/socket_helpers.rs`]: [1, 'made inside `egress::make`'],
  [`${SDK}/citadel_proto/src/proto/misc/native_wt_endpoint.rs`]: [1, "a server's listener"],
  [`${SDK}/citadel_proto/src/proto/link/reattach/v3/rig_gate.rs`]: [1, 'a test rig'],
  [`${SDK}/citadel_proto/src/proto/link/reattach/v3/rig_proxy.rs`]: [1, 'a test rig'],
  [`${SDK}/netbeam/src/sync/mod.rs`]: [1, 'a test pair of its own'],
  [`${AGENT}/kernel/apps/net/system.rs`]: [1, "an app's own request, which is the person's traffic"],
  [`${AGENT}/updater/watch_os.rs`]: [1, 'asks this computer whether the agent answers'],
};

function* rustFiles(dir) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'tests') yield* rustFiles(path);
    } else if (name.endsWith('.rs') && !/_tests?\.rs$|^tests?\.rs$|test_support/.test(name)) {
      yield path;
    }
  }
}

/** Without comments, and without the test module a file ends in. */
function production(source) {
  const tests = source.search(/^#\[cfg\((?:all\()?test\b[^\n]*\n(?:#\[[^\n]*\n)*(?:pub(?:\([^)]*\))? )?mod \w+ \{/m);
  return (tests < 0 ? source : source.slice(0, tests)).replace(/^\s*\/\/.*$/gm, '');
}

const missing = TREES.filter((tree) => !existsSync(join(ROOT, tree)));
if (missing.length > 0) {
  console.error(`FAIL: not here to be read: ${missing.join(', ')}`);
  process.exit(1);
}

const found = new Map();
let read = 0;
for (const tree of TREES) {
  for (const path of rustFiles(join(ROOT, tree))) {
    read += 1;
    const code = production(readFileSync(path, 'utf8')).replace(THROUGH, '');
    const hits = code.match(OPENS)?.length ?? 0;
    if (hits > 0) found.set(relative(ROOT, path), hits);
  }
}

const wrong = [];
for (const [file, hits] of found) {
  const [allowed, why] = ALLOWED[file] ?? [0, ''];
  if (hits !== allowed) {
    wrong.push(`${file}: ${hits} socket(s) or lookup(s) of its own, ${allowed} listed${why && ` (${why})`}`);
  }
}
for (const file of Object.keys(ALLOWED)) {
  if (!found.has(file)) wrong.push(`${file}: listed, and opens none`);
}
if (wrong.length > 0) {
  console.error(
    `FAIL: make a connection with citadel_io::egress, or list it here with its reason:\n  ${wrong.join('\n  ')}`,
  );
  process.exit(1);
}
console.log(`OK: ${read} file(s) read; every connection of the agent's own goes through citadel_io::egress.`);
