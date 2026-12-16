#!/usr/bin/env node
/**
 * Every workflow job that pulls from Docker Hub logs in as our account first
 * (.github/actions/docker-hub-login), and every workflow_call on the way passes it the secrets.
 *
 * None of them logged in, so every pull read the runner image's own Docker config, whose Docker
 * Hub credential Docker Hub refuses: "unauthorized: incorrect username or password", then
 * "toomanyrequests: too many failed login attempts for username or IP address". All of CI went red
 * on it, master's Publish included (run 49895454093). The rule is in scripts/lib/docker-hub-login.mjs.
 *
 * Node 18-compatible and dependency-free, like the other workflow gates: it reads text.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOGIN_ACTION, dockerHubOffences } from './lib/docker-hub-login.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = '.github/workflows';

if (!existsSync(join(ROOT, LOGIN_ACTION, 'action.yml'))) {
  console.error(`::error::${LOGIN_ACTION}/action.yml is missing -- every step this gate requires runs nothing`);
  process.exit(1);
}
const workflows = Object.fromEntries(
  readdirSync(join(ROOT, DIR))
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => [`${DIR}/${f}`, readFileSync(join(ROOT, DIR, f), 'utf8')]),
);
const readScript = (path) => {
  const full = join(ROOT, path);
  return existsSync(full) ? readFileSync(full, 'utf8') : null;
};

const { offences, pulling } = dockerHubOffences(workflows, readScript);
if (pulling === 0) {
  console.error('::error::found no job that pulls from Docker Hub -- this gate cannot fail as written');
  process.exit(1);
}
if (offences.length > 0) {
  for (const o of offences) console.error(`::error file=${o.file},line=${o.line}::${o.why}`);
  console.error(`\nFAIL: ${offences.length} Docker Hub pull(s) or call(s) would read the runner image's refused credential, or go anonymous unnoticed.`);
  process.exit(1);
}
console.log(`  Docker Hub: all ${pulling} pulling job(s) log in as our account first  ok`);
