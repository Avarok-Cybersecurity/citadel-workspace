/**
 * The agent README must name the directory the agent really writes to.
 *
 * That directory IS the tester's account: identity and key material, with no
 * server-side copy. The README said `./internal-service-data` while the binary
 * defaulted to `./data`, so a tester who backed up the documented directory
 * backed up nothing, and one who deleted `./data` to "reset" lost the account.
 *
 * The agent has no default directory (startup_config.rs refuses to start
 * without one), so the directory a tester should name is the one every
 * installer passes: `CitadelAgentDataDirectoryName` under the home directory,
 * read from apps/macos-agent/Info.plist (scripts/lib/agent-settings.py), never
 * listed here.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS = 'apps/macos-agent/Info.plist';
const README = 'docs/AGENT_README.md';

const settings = readFileSync(join(ROOT, SETTINGS), 'utf8');
const name = settings.match(/<key>CitadelAgentDataDirectoryName<\/key>\s*<string>([^<]+)<\/string>/);
if (!name) {
  console.error(`FAIL: could not find CitadelAgentDataDirectoryName in ${SETTINGS}; the pattern must have changed.`);
  process.exit(1);
}
const dir = `~/${name[1]}`;

const readme = readFileSync(join(ROOT, README), 'utf8');
// Every inline `./path` except the binary itself (`./citadel-agent`, `.exe`).
const named = [...readme.matchAll(/`((?:\.|~)\/[A-Za-z0-9_.-]+)`/g)].map((m) => m[1]).filter((d) => !d.startsWith('./citadel-agent'));
const wrong = [...new Set(named.filter((d) => d !== dir))];
if (!named.includes(dir) || wrong.length > 0) {
  console.error(
    `FAIL: the installers keep the account in \`${dir}\` (${SETTINGS}), but ${README} ` +
      (named.includes(dir) ? '' : `never names it`) +
      (wrong.length ? `${named.includes(dir) ? '' : ' and '}names ${wrong.map((d) => `\`${d}\``).join(', ')} instead` : '') +
      '.\nA tester backs up, moves or deletes the directory the README names.',
  );
  process.exit(1);
}
console.log(`check-agent-readme-names-the-data-dir: ${README} names \`${dir}\`, the installers' directory (${SETTINGS}).`);
