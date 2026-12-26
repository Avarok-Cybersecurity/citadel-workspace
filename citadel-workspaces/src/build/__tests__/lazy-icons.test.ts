import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isLazyIcon, lucideIconFiles } from '../lazy-icons';

const BARREL: string = [
  "export { default as Earth, default as EarthIcon, default as Globe2, default as LucideGlobe2 } from './icons/earth.js';",
  "export { default as CalendarPlus, default as CalendarPlusIcon } from './icons/calendar-plus.js';",
  "export { default as Layers } from './icons/layers.js';",
].join('\n');

describe('the icons a lazy surface keeps to itself', () => {
  it('names the file each listed icon lives in, aliases included', () => {
    expect(lucideIconFiles("export { CalendarPlus, Globe2 } from 'lucide-react';", BARREL)).toEqual(['icons/calendar-plus.js', 'icons/earth.js']);
  });

  it('refuses a name lucide does not have, and a module that lists nothing', () => {
    expect(() => lucideIconFiles("export { Calendarplus } from 'lucide-react';", BARREL)).toThrow('Calendarplus is not an icon');
    expect(() => lucideIconFiles("export { CalendarPlus } from './elsewhere';", BARREL)).toThrow('re-exports nothing');
  });

  it("matches only those files in lucide-react's ESM build", () => {
    const files: readonly string[] = ['icons/earth.js'];
    expect(isLazyIcon('/x/node_modules/lucide-react/dist/esm/icons/earth.js', files)).toBe(true);
    expect(isLazyIcon('C:\\x\\node_modules\\lucide-react\\dist\\esm\\icons\\earth.js', files)).toBe(true);
    expect(isLazyIcon('/x/node_modules/lucide-react/dist/esm/icons/layers.js', files)).toBe(false);
    expect(isLazyIcon('/x/src/icons/earth.js', files)).toBe(false);
  });

  it("reads the Calendar's own list against the installed lucide-react", () => {
    const barrel: string = readFileSync(join(createRequire(import.meta.url).resolve('lucide-react/package.json'), '..', 'dist', 'esm', 'lucide-react.js'), 'utf8');
    const calendar: string = readFileSync(join(process.cwd(), 'src', 'components', 'calendar', 'calendar-icons.ts'), 'utf8');
    expect(lucideIconFiles(calendar, barrel)).toHaveLength(9);
  });

  it("reads the network path's own list against the installed lucide-react", () => {
    const barrel: string = readFileSync(join(createRequire(import.meta.url).resolve('lucide-react/package.json'), '..', 'dist', 'esm', 'lucide-react.js'), 'utf8');
    const network: string = readFileSync(join(process.cwd(), 'src', 'components', 'network-path', 'network-path-icons.ts'), 'utf8');
    expect(lucideIconFiles(network, barrel)).toHaveLength(6);
  });
});
