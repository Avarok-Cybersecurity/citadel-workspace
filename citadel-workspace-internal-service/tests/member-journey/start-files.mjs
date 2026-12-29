/**
 * Whether a built page has every file it fetches as it starts: what index.html names, and the WASM
 * client, which the page's own code asks for. Each one missing is named.
 *
 *   node start-files.mjs <the built page>               the files are in it
 *   node start-files.mjs <the built page> <its address>  and each is answered with 200 and is itself
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WASM_CLIENT, wasmClientProblem } from '../../../citadel-workspaces/scripts/lib/dist-wasm-client.mjs';

/** The site's own files index.html names, and the WASM client. */
export function startFiles(html) {
  const named = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="\/([^"/][^"]*)"/g)].map((m) => m[1].split(/[?#]/)[0]);
  return [...new Set([...named, WASM_CLIENT])];
}

export function missingFrom(folder) {
  const missing = startFiles(readFileSync(join(folder, 'index.html'), 'utf8')).filter((file) => file !== WASM_CLIENT && !existsSync(join(folder, file)));
  const client = wasmClientProblem(folder);
  return [...missing.map((file) => `/${file} is not in the built page`), ...(client === undefined ? [] : [client])];
}

/** What `site` answers otherwise than with the file `folder` holds. */
export async function notAnswered(folder, site) {
  const found = [];
  for (const file of startFiles(readFileSync(join(folder, 'index.html'), 'utf8'))) {
    const answer = await fetch(new URL(file, site), { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    const body = Buffer.from(await answer.arrayBuffer());
    if (answer.status !== 200) found.push(`/${file} is answered with ${answer.status}`);
    else if (!body.equals(readFileSync(join(folder, file)))) found.push(`/${file} is answered with something else (${answer.headers.get('content-type')})`);
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, site] = process.argv.slice(2);
  const problems = missingFrom(folder);
  if (problems.length === 0 && site !== undefined) problems.push(...await notAnswered(folder, site));
  for (const problem of problems) console.error(`::error::${problem.split('\n')[0]}`);
  if (problems.length > 0) process.exit(1);
  console.log(`${startFiles(readFileSync(join(folder, 'index.html'), 'utf8')).length} files the page fetches as it starts are ${site === undefined ? 'in it' : `answered at ${site}`}`);
}
