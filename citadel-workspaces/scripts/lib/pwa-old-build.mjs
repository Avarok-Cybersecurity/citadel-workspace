/**
 * The build before this one, as a browser that visited then still keeps it: a copy of dist/ whose
 * router has never heard of one address. Every hashed file of it has a name of its own, as a real
 * older build's have: a new worker keeps what it already holds under a hashed name.
 */
import { cp, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { withShellRevision } from './pwa-deploy.mjs';

const TEXT = new Set(['.js', '.css', '.html', '.json']);
const HASH = /-([A-Za-z0-9_-]{8})\.(?:js|css)$/;

/** Copies `dist` to `root` without the route `path`; every address under it is unknown there. */
export async function writeOlderBuild(dist, root, path) {
  await cp(dist, root, { recursive: true, filter: (file) => !file.endsWith('.map') });
  const older = new Map();
  for (const name of await readdir(join(root, 'assets'))) {
    const hash = HASH.exec(name)?.[1];
    if (hash) older.set(name, name.replace(`-${hash}.`, `-${[...hash].reverse().join('').replace(/^-/, '_')}_.`));
  }
  const hashedName = new RegExp([...older.keys()].map((n) => n.replace(/[.$]/g, '\\$&')).sort((a, b) => b.length - a.length).join('|'), 'g');
  // The bundler makes each path of app-route-paths.json a constant of its own: `x="/s",`.
  let forgotten = 0;
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !TEXT.has(extname(entry.name))) continue;
    const file = join(entry.parentPath, entry.name);
    const before = await readFile(file, 'utf8');
    const after = before
      .replace(hashedName, (name) => older.get(name))
      .replaceAll(`="${path}",`, () => { forgotten += 1; return '="/not-in-this-build",'; });
    if (after !== before) await writeFile(file, after);
  }
  if (forgotten !== 1) throw new Error(`the route table names ${path} ${forgotten} times in the bundle, not once: this would not be a build without it`);
  for (const [name, old] of older) await rename(join(root, 'assets', name), join(root, 'assets', old));
  const worker = join(root, 'sw.js');
  await writeFile(worker, withShellRevision(await readFile(worker, 'utf8'), 'a'));
}
