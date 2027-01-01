// @vitest-environment node
/** The build writes its entry chunk into sw.js (src/build/worker-shell-entry.ts), or stops. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { withShellEntry, workerShellEntryPlugin } from '../worker-shell-entry';

const HTML: string = '<link rel="modulepreload" href="/assets/vendor-aa.js"><script type="module" crossorigin src="/assets/index-Ab_1-x.js"></script>';

describe('the entry chunk in sw.js', () => {
  it('stands before the worker’s own code, which is unchanged', () => {
    expect(withShellEntry('importScripts("x.js");', HTML)).toBe('self.__CITADEL_SHELL_ENTRY__="/assets/index-Ab_1-x.js";importScripts("x.js");');
  });

  it('stops the build where the page names no entry, or more than one', () => {
    expect(() => withShellEntry('', '<html></html>')).toThrow(/entry/);
    expect(() => withShellEntry('', `${HTML}${HTML}`)).toThrow(/entry/);
  });

  it('is written into the built worker, from the built page', () => {
    const dist: string = mkdtempSync(path.join(tmpdir(), 'worker-entry-'));
    try {
      writeFileSync(path.join(dist, 'index.html'), HTML);
      writeFileSync(path.join(dist, 'sw.js'), 'worker();');
      workerShellEntryPlugin(dist).closeBundle.handler();
      expect(readFileSync(path.join(dist, 'sw.js'), 'utf8')).toBe(withShellEntry('worker();', HTML));
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});
