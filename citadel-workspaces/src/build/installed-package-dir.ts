import path from 'node:path';

/**
 * The directory of package `name` installed at or above `fromDir`, looked up as Node does: the
 * nearest `node_modules/<name>` on the way to the root. A fixed relative path cannot serve both
 * layouts the config runs in, the dev container's (/app/node_modules) and a hoisted checkout's.
 */
export function installedPackageDir(name: string, fromDir: string, isDir: (dir: string) => boolean): string {
  for (let dir: string = path.resolve(fromDir); ; dir = path.dirname(dir)) {
    const candidate: string = path.join(dir, 'node_modules', name);
    if (isDir(candidate)) return candidate;
    if (path.dirname(dir) === dir) throw new Error(`${name} is not installed above ${fromDir}`);
  }
}
