// Runs safari-snippet.js in Playwright WebKit on https://example.com against wt_test_agent (echo),
// so the snippet the owner pastes is known to work before he does. node verify-snippet.mjs
import { readFileSync } from 'node:fs';
import { pw, freePort, spawnJsonLines, until } from './common.mjs';
import { fileURLToPath } from 'node:url';
/** The repository root: this file is in docs/contracts/loopback-wt/harness/. */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const AGENT = ROOT + 'citadel-internal-service/target/debug/examples/wt_test_agent';
const port = await freePort();
const agent = spawnJsonLines(AGENT, [String(port), 'https://example.com', '600', '1200']);
const { link } = await until('link', () => agent.lines[0]);
const b = await pw.webkit.launch(); const p = await b.newPage();
await p.route('https://example.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<title>e</title>' }));
await p.goto('https://example.com/');
const snippet = readFileSync(new URL('./safari-snippet.js', import.meta.url), 'utf8').replace('PASTE-LINK-HERE', link);
const r = await p.evaluate(snippet);
console.log(b.version(), JSON.stringify(r));
await b.close(); agent.child.kill();
process.exit(r.announced_matches_link && r.answer.includes('GetSessions') ? 0 : 1);
