import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { missingFrom, notAnswered, startFiles } from './start-files.mjs';

const CLIENT = 'wasm/citadel_internal_service_wasm_client_bg.wasm';
const HTML = '<link rel="icon" href="/favicon.ico"><link href="https://elsewhere.test/x.css"><script type="module" crossorigin src="/assets/index-a.js"></script>';

function page(t, without) {
  const folder = mkdtempSync(join(tmpdir(), 'start-files-'));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const [file, body] of [['index.html', HTML], ['favicon.ico', 'i'], ['assets/index-a.js', 'j'], [CLIENT, Buffer.from([0, 0x61, 0x73, 0x6d, 1])]]) {
    if (file === without) continue;
    mkdirSync(join(folder, file, '..'), { recursive: true });
    writeFileSync(join(folder, file), body);
  }
  return folder;
}

test("what index.html names of the site's own, and the WASM client", () => {
  assert.deepEqual(startFiles(HTML), ['favicon.ico', 'assets/index-a.js', CLIENT]);
});

test('a file that is missing is named', (t) => {
  assert.deepEqual(missingFrom(page(t)), []);
  assert.match(missingFrom(page(t, 'assets/index-a.js')).join(), /^\/assets\/index-a\.js is not in the built page$/);
  assert.match(missingFrom(page(t, CLIENT)).join(), /holds no WASM client/);
});

test('a site that answers 404, or with another file, is found out', async (t) => {
  const folder = page(t);
  const site = createServer((ask, answer) => {
    if (ask.url === '/favicon.ico') answer.writeHead(404).end();
    else if (ask.url === `/${CLIENT}`) answer.end(HTML);
    else answer.end(readFileSync(join(folder, ask.url)));
  });
  await new Promise((up) => site.listen(0, '127.0.0.1', up));
  t.after(() => site.close());
  const found = await notAnswered(folder, `http://127.0.0.1:${site.address().port}/`);
  assert.equal(found.length, 2);
  assert.match(found[0], /^\/favicon\.ico is answered with 404$/);
  assert.match(found[1], /wasm is answered with something else/);
});
