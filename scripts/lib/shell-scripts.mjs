/** Every shell script this repository tracks, and the shell that reads it. */
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SHEBANG = /^#!\s*\S*?(?:\/env\s+(?:-S\s+)?)?([a-z]+)(?:\s|$)/;

/**
 * The shell a file is for: its shebang's, or bash for a `.sh` with none (the sourced libraries,
 * which only bash scripts source). Null for anything that is not a shell script. Pure.
 */
export function shellOf(path, text) {
  const first = text.split('\n', 1)[0];
  if (first.startsWith('#!')) {
    const name = SHEBANG.exec(first)?.[1].split('/').pop();
    return ['bash', 'sh', 'zsh', 'dash'].includes(name) ? name : null;
  }
  return path.endsWith('.sh') ? 'bash' : null;
}

/** @returns {{ path: string, text: string, shell: string, sourced: boolean }[]} */
export function trackedShellScripts(root) {
  const listed = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  const scripts = [];
  for (const path of listed.split('\0').filter(Boolean)) {
    // By name first: reading every tracked file to look for a shebang would read the binaries too.
    if (!path.endsWith('.sh') && !/^(\.githooks|packaging|scripts|docker|deploy)\//.test(path)) continue;
    // A file deleted but not yet staged is still listed; a submodule pointer is a directory.
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    const text = readFileSync(join(root, path), 'utf8');
    const shell = shellOf(path, text);
    if (shell) scripts.push({ path, text, shell, sourced: !text.startsWith('#!') });
  }
  return scripts;
}
