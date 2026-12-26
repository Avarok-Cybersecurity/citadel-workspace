/**
 * A folder's Cargo.toml as its own repository needs it. Pure. Inside this repository a crate
 * reaches another folder by path and, for crates.io, by version; the other folder is not in the
 * upstream repository, so there the path goes and the version is what remains.
 */
import { posix } from 'node:path';

const PATH = /\bpath\s*=\s*"([^"]*)"/;

/** @param {string} text @param {string} file the manifest, relative to the folder */
export function standaloneManifest(text, file) {
  return text.split('\n').map((line, i) => {
    const code = line.replace(/(^|\s)#.*$/, '');
    const path = PATH.exec(code)?.[1];
    if (path === undefined || !posix.join(posix.dirname(file), path).startsWith('..')) return line;
    const where = `${file}:${i + 1}: '${path}' leaves the folder`;
    if (!/\{.*\}/.test(code)) throw new Error(`${where}; write the dependency on one line so its path can be dropped`);
    if (!/\bversion\s*=\s*"/.test(code)) throw new Error(`${where} and has no version, so the exported repository could not build it`);
    return line.replace(/\bpath\s*=\s*"[^"]*"\s*,\s*/, '').replace(/\s*,\s*path\s*=\s*"[^"]*"/, '');
  }).join('\n');
}
