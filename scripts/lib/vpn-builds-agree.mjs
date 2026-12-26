/**
 * Which features a build file really gives cargo, read from the file itself, and whether the
 * shipped agent and the servers agree on `vpn` (scripts/check-vpn-builds-agree.mjs). A command this
 * cannot read is a finding, never "off".
 */
import { expectFromFeatures } from '../../citadel-protocol/ci/vpn-build-flag-core.mjs';

/** The file's commands: comment lines dropped, continued lines joined. */
const commands = (text) => text.replace(/^\s*#.*\n/gm, '').replace(/\\\n\s*/g, ' ').split('\n');

/** Every value the file gives its `features` variable (each case arm, each append). */
function assigned(text) {
  const values = [...text.replace(/^\s*#.*\n/gm, '').matchAll(/(?:^|[\s;)$])features\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^\s;]+))/gm)];
  return values.map((m) => m[1] ?? m[2] ?? m[3]);
}

const hasVpn = (list) => expectFromFeatures(list.split(',').map((f) => f.trim().split('/').at(-1)).join(',')) === 'present';

/**
 * Whether each build of `what` in `text` turns `vpn` on, one entry per command. A `$features` that
 * has it on any path through the file (one platform's case arm) counts as on. Throws when the file
 * builds it nowhere, or in a way this cannot read.
 */
export function vpnOf({ text, what, file }) {
  const builds = commands(text).filter((line) => /\b(?:cargo|wasm-pack) build\b/.test(line) && line.includes(what));
  if (builds.length === 0) throw new Error(`${file}: no build of ${what} found`);
  return builds.map((line) => {
    if (/--all-features\b/.test(line)) return true;
    const flags = [...line.matchAll(/(?:--features|-F)[ =](?:"([^"]*)"|'([^']*)'|(\S+))/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    if (flags.length === 0) return false;
    return flags.some((value) => {
      if (/^\$\{?features\}?$/.test(value)) {
        const values = assigned(text);
        if (values.length === 0) throw new Error(`${file}: $features is given to cargo but never set`);
        return values.some(hasVpn);
      }
      if (value.includes('$')) throw new Error(`${file}: cannot read --features ${value}`);
      return hasVpn(value);
    });
  });
}

/** `agents` and `servers`: [{ file, builds }]. An agent with `vpn` needs every server build with it; a server with it needs nothing. */
export function agreementFindings({ agents, servers }) {
  const on = agents.filter((a) => a.builds.some(Boolean));
  if (on.length === 0) return [];
  return servers.flatMap(({ file, builds }) =>
    builds.every(Boolean) ? [] : [`${file} builds a server without \`vpn\`, but ${on.map((a) => a.file).join(' and ')} ships the agent with it: that server would refuse its members' VPN on every path`]);
}
