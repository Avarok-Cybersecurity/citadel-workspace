#!/usr/bin/env node
/**
 * Every file the Citadel Docs runtime and the Calendar load, and every local file the dev UI's
 * build config reaches, is inside a directory the dev UI container mounts.
 *
 * The ui service sees only what docker-compose.yml mounts into /app. When the cdoc glue moved to
 * citadel-workspaces/vendor/, nothing mounted it: every document open in the local stack failed
 * to import its glue, while every host-side check (vitest, the production build) passed, since
 * the host has the whole tree. The runtime loads two kinds of thing:
 *
 *   - modules by dynamic import, from src/lib/cdoc/engine/load-wasm.ts (the glues);
 *   - files by URL, from src/lib/cdoc/asset-urls.ts (binaries, faces, patterns), served from public/.
 *
 * The Calendar loads the same two kinds, from src/lib/calendar/engine/load-calendar-wasm.ts (its
 * glue) and src/lib/calendar/asset-urls.ts (its binary), and is held to the same rule.
 *
 * Each is resolved to its path under citadel-workspaces/, must exist (so a renamed constant
 * cannot leave this checking nothing), and must sit under a mounted path.
 *
 * The build config is held to it too. The container mounts vite.config.ts, postcss.config.js and
 * tailwind.config.ts one by one, so a file one of them imports or names by path is absent there
 * unless it is mounted as well. postcss.config.js came to import scripts/lib/lazy-stylesheet.mjs
 * and name tailwind.calendar.config.ts; neither was mounted, every stylesheet request answered
 * 500, and every integration job opened a white page. So each mounted config's local imports and
 * `here('./…')` / `new URL('./…', import.meta.url)` paths are followed, transitively.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UI = 'citadel-workspaces';
const COMPOSE = 'docker-compose.yml';
/** Each runtime, its loader and its URLs, and how many of each its shape has (fewer means it changed). */
const RUNTIMES = [
  // Two glues by import; two binaries, the faces and the patterns by URL.
  { name: 'Citadel Docs', loader: `${UI}/src/lib/cdoc/engine/load-wasm.ts`, urls: `${UI}/src/lib/cdoc/asset-urls.ts`, imports: 2, served: 4 },
  // One glue by import; its binary by URL.
  { name: 'Calendar', loader: `${UI}/src/lib/calendar/engine/load-calendar-wasm.ts`, urls: `${UI}/src/lib/calendar/asset-urls.ts`, imports: 1, served: 1 },
];

const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const fail = (message) => {
  console.error(`check-ui-mounts-serve-cdoc: ${message}`);
  process.exit(1);
};

const service = read(COMPOSE).match(/^ {2}ui:\n((?: {4,}.*\n|\s*\n)*)/m);
if (!service) fail(`no ui service in ${COMPOSE}, so nothing was checked.`);
const mounted = [...service[1].matchAll(new RegExp(`^\\s+- \\./(${UI}/[^:]+):/app/[^:\\s]+(?::\\w+)?\\s*$`, 'gm'))].map((m) => m[1]);
if (mounted.length === 0) fail(`found no ./${UI}/... mount on the ui service; its shape changed.`);

const loaded = RUNTIMES.flatMap(({ name, loader, urls: urlFile, imports: wantImports, served }) => {
  const imports = [...new Set([...read(loader).matchAll(/import\('([^']+)'\)/g)].map((m) => posix.normalize(posix.join(posix.dirname(loader), m[1]))))];
  const urls = [...read(urlFile).matchAll(/=\s*'(\/[^']*)'/g)].map((m) => posix.normalize(`${UI}/public${m[1]}`).replace(/\/$/, ''));
  if (imports.length < wantImports || urls.length < served) fail(`${name}: found ${imports.length} import(s) in ${loader} and ${urls.length} URL(s) in ${urlFile}; their shape changed.`);
  return [...imports, ...urls];
});
/** The build config the ui service mounts, and every local file it imports or names, transitively. */
const CONFIGS = ['vite.config.ts', 'postcss.config.js', 'tailwind.config.ts'].map((file) => `${UI}/${file}`);
const LOCAL = /(?:\bfrom\s*|\bimport\(\s*|\bhere\(\s*|\bnew URL\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
const isFile = (path) => existsSync(join(ROOT, path)) && statSync(join(ROOT, path)).isFile();
const resolveLocal = (from, spec) => {
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  return ['', '.ts', '.tsx', '.mjs', '.js'].map((ext) => `${base}${ext}`).find(isFile) ?? base;
};
const reached = new Set();
const pending = [...CONFIGS];
while (pending.length > 0) {
  const file = pending.pop();
  if (reached.has(file)) continue;
  reached.add(file);
  if (!/\.(ts|tsx|mjs|js)$/.test(file) || !isFile(file)) continue;
  for (const [, spec] of read(file).matchAll(LOCAL)) pending.push(resolveLocal(file, spec));
}
const configFiles = [...reached].filter((path) => path.startsWith(`${UI}/`));
if (configFiles.length < CONFIGS.length + 2) fail(`followed only ${configFiles.length} file(s) from ${CONFIGS.join(', ')}; their shape changed.`);
loaded.push(...configFiles);

const absent = loaded.filter((path) => !existsSync(join(ROOT, path)));
if (absent.length > 0) fail(`the runtime loads paths that do not exist:\n${absent.map((p) => `  ${p}`).join('\n')}`);

const inside = (path, base) => path === base || path.startsWith(`${base}/`);
const unmounted = loaded.filter((path) => !mounted.some((base) => inside(path, base)));
if (unmounted.length > 0) {
  console.error('The Citadel Docs or Calendar runtime, or the dev UI build config, loads files the dev UI container cannot see:\n');
  for (const path of unmounted) console.error(`  ${path}: under none of ${mounted.length} mounts of the ui service in ${COMPOSE}`);
  console.error(`\nOpening a document or the Calendar, or any stylesheet, in the local stack fails. Mount the file or its directory on the ui service.`);
  process.exit(1);
}

console.log(`  ${loaded.length} path(s) the Citadel Docs and Calendar runtimes and the build config load are mounted in the dev UI container  ok`);
