/**
 * A deployment whose every file has to be downloaded again, served slowly: what a real release is to
 * a device on an ordinary line. deployNewBuild (pwa-deploy.mjs) changes the shell alone, so its
 * download is one file; here each precached asset gets a new revision too, in sw.js and in the sized
 * list, as a build that renamed its chunks would.
 */
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deployNewBuild } from './pwa-deploy.mjs';

/** Imported by the generated worker, so a deploy's copy of it is the one the new worker runs. */
export const DOWNLOAD_SCRIPT = 'precache-progress-sw.js';

/** A hosted page is served with its deployment's domain; without one the app stops at its error screen. */
export async function fillDeployment(root) {
  const indexPath = join(root, 'index.html');
  const html = await readFile(indexPath, 'utf8');
  const empty = '<meta name="citadel-tenant-domain" content=""';
  if (!html.includes(empty)) throw new Error('index.html has no empty citadel-tenant-domain to fill');
  await writeFile(indexPath, html.replace(empty, '<meta name="citadel-tenant-domain" content="update-check.invalid"'));
}

/** Deploys into `root`; the new worker's download script is `scriptFrom`'s. Resolves to how many files changed. */
export async function deployEveryFileAnew(root, scriptFrom) {
  await deployNewBuild(root);
  await copyFile(join(scriptFrom, DOWNLOAD_SCRIPT), join(root, DOWNLOAD_SCRIPT));

  const swPath = join(root, 'sw.js');
  const listPath = join(root, 'precache-manifest.json');
  const list = JSON.parse(await readFile(listPath, 'utf8'));
  const hashed = list.filter((entry) => entry.revision === null);
  let inWorker = 0;
  const sw = (await readFile(swPath, 'utf8')).replace(/(\{url:"[^"]+",revision:)null/g, (_m, head) => { inWorker += 1; return `${head}"deployed"`; });
  if (inWorker === 0 || inWorker !== hashed.length) {
    throw new Error(`sw.js lists ${inWorker} hashed files and precache-manifest.json ${hashed.length}: this deploy would not be the one a build makes`);
  }
  for (const entry of hashed) entry.revision = 'deployed';
  await writeFile(swPath, sw);
  await writeFile(listPath, JSON.stringify(list));
  return hashed.length;
}

/**
 * Holds every precache fetch `delayMs`, once `start`ed, and measures them: how many, how many at once,
 * and how long from the first asked to the last answered. `drop`s the line: every connection is cut
 * and none answered until `back`, as when a phone loses its network.
 */
export function slowPrecache(origin, delayMs) {
  let on = false;
  let down = false;
  let firstAt = 0;
  let lastAt = 0;
  let files = 0;
  let now = 0;
  let most = 0;
  let resumedAt = null;
  let wasDown = false;
  return {
    start: () => { on = true; },
    stop: () => { on = false; },
    drop: () => { down = true; },
    back: () => { down = false; wasDown = true; },
    /** When the first file was asked for after the line came back; null until then. */
    resumedAt: () => resumedAt,
    downloaded: () => ({ files, atOnce: most, seconds: (lastAt - firstAt) / 1000 }),
    delay: async (req) => {
      if (down) { req.socket.destroy(); return; }
      const { pathname } = new URL(req.url, origin);
      // The page's own loads and the update check itself are not the download being slowed.
      if (!on || req.headers['sec-fetch-dest'] !== 'empty' || /^\/(sw\.js|version\.json|precache-manifest\.json)$/.test(pathname)) return;
      firstAt ||= Date.now();
      if (wasDown) resumedAt ??= Date.now();
      files += 1;
      now += 1;
      most = Math.max(most, now);
      await new Promise((ok) => setTimeout(ok, delayMs));
      now -= 1;
      if (down) { req.socket.destroy(); return; }
      lastAt = Date.now();
    },
  };
}
