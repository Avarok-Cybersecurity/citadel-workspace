/** Every reload goes through `reloadPage`, which carries drafts and unsent messages; the source is read, comments aside. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const ROOT: string = join(process.cwd(), 'src');
/** The reload itself; and the boot page that wipes an unreadable database before anything can be typed. */
const MAY_RELOAD: readonly string[] = ['lib/chat/draft-handoff.ts', 'storage-version-recovery.ts'];
const code = (file: string): string => readFileSync(join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

it('nothing else reloads the page', () => {
  const files: string[] = (readdirSync(ROOT, { recursive: true }) as string[]).filter((f: string) => /\.tsx?$/.test(f) && !f.includes('__tests__'));
  expect(files.length).toBeGreaterThan(1000);
  expect(files.filter((f: string) => /location\.reload\(/.test(code(f))).sort()).toEqual([...MAY_RELOAD].sort());
});
