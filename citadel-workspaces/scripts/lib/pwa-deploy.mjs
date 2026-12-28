/**
 * A deployment, as a browser sees one, applied to a served copy of dist/: new sw.js bytes, and a
 * marker in the shell so a check can tell which build a page is showing.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const DEPLOY_MARKER = 'PWA-DEPLOYED-BUILD';

/** The deploy marker the page's shell carries, or '' for the build before it. */
export function readDeployMarker(page) {
  return page.evaluate(
    () => document.querySelector('meta[name="x-deploy-marker"]')?.getAttribute('content') ?? '',
  );
}

/** `sw.js` with a revision of its own for the shell ("/"), made of `digit`: the worker fetches the shell anew. */
export function withShellRevision(swSource, digit) {
  const bumped = swSource.replace(
    /(\{url:"\/",revision:")([^"]+)(")/,
    (_m, head, rev, tail) => `${head}${digit.repeat(rev.length)}${tail}`,
  );
  if (bumped === swSource) {
    // Fail loudly rather than silently testing a deployment that changed nothing:
    // workbox's minified manifest shape is what this pattern depends on.
    throw new Error('could not bump the shell ("/") precache revision in sw.js - the manifest shape changed, so this check is no longer simulating a real deployment');
  }
  return bumped;
}

export async function deployNewBuild(root) {
  // What a deployment looks like to a browser: different sw.js bytes.
  //
  // The shell is ALSO given a marker, and its precache revision bumped so the
  // new worker refetches it rather than serving the copy it already cached.
  // Without a content difference there is nothing to observe, and "the new
  // version is live" cannot be asserted at all - only guessed at from
  // registration internals, which report the same values while a worker is
  // installing as they do once it has been promoted.
  const swPath = join(root, 'sw.js');
  const indexPath = join(root, 'index.html');
  const before = await readFile(indexPath, 'utf8');
  if (before.includes(DEPLOY_MARKER)) {
    throw new Error('the shell already carries the deploy marker before deploying');
  }
  // A <meta>, NOT the <title>. The title used to carry this, and stopped
  // working the moment the app began setting document.title per route: the
  // marker arrives in the HTML, React hydrates, <DocumentTitle /> overwrites
  // it, and a check that reads document.title can never see it. That failure
  // looks exactly like a broken update path, which is the one thing this
  // check exists to distinguish. A meta element is part of the same shell and
  // nothing in the app rewrites it.
  if (!before.includes('</head>')) {
    throw new Error('cannot mark the shell: no </head> in index.html');
  }
  await writeFile(
    indexPath,
    before.replace('</head>', `  <meta name="x-deploy-marker" content="${DEPLOY_MARKER}">\n  </head>`),
  );

  const bumped = withShellRevision(await readFile(swPath, 'utf8'), 'd');
  await writeFile(swPath, bumped + '\n// deployed\n');

  // The sized precache list the worker's progress script reads (src/build/precache-manifest.ts),
  // deployed with it: the shell's new revision and size, as a real build writes them together.
  const listPath = join(root, 'precache-manifest.json');
  const list = JSON.parse(await readFile(listPath, 'utf8'));
  const shell = list.find((entry) => entry.url === '/');
  if (!shell) throw new Error('precache-manifest.json lists no shell ("/"): the deploy would not be counted');
  shell.revision = 'd'.repeat(shell.revision.length);
  shell.size = Buffer.byteLength(await readFile(indexPath, 'utf8'));
  await writeFile(listPath, JSON.stringify(list));
}
