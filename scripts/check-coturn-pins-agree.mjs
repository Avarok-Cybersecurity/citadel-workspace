#!/usr/bin/env node
// The coturn the browser tests build on macOS is the coturn the relays run.
//
// citadel-protocol/ is a workspace of its own in CI and cannot read deploy/, so its macOS build
// (ci/coturn-macos.sh) carries the pin too. This holds the two copies equal: a relay update that
// leaves the test build behind fails here, not silently in a test run against an older server.
//
// Usage: check-coturn-pins-agree.mjs [relay script] [test script]   (default: the committed two)
import { readFileSync } from 'node:fs';

const [relay = 'deploy/turn/server/build-coturn.sh', tests = 'citadel-protocol/ci/coturn-macos.sh'] =
  process.argv.slice(2);

function pin(path) {
  const text = readFileSync(path, 'utf8');
  const value = (name) => {
    const found = text.match(new RegExp(`^${name}=(\\S+)$`, 'm'));
    if (!found) throw new Error(`${path} sets no ${name}`);
    return found[1];
  };
  return { version: value('VERSION'), sha256: value('SHA256') };
}

const a = pin(relay);
const b = pin(tests);
if (a.version !== b.version || a.sha256 !== b.sha256) {
  console.error(`::error::${tests} builds coturn ${b.version} (${b.sha256}); the relays run ${a.version} (${a.sha256}) from ${relay}. Set both to the same pin.`);
  process.exit(1);
}
console.log(`check-coturn-pins-agree: ${relay} and ${tests} both pin coturn ${a.version} (${a.sha256}).`);
