/**
 * Lucide icons that load with the one surface that draws them, instead of in the icon chunk the
 * landing page downloads. vite.config.ts puts every lucide-react module in one chunk, which is on
 * the critical path, so an icon imported only by a lazily loaded surface still cost every page
 * its bytes. A surface lists its own icons in one module that re-exports them from lucide-react
 * (components/calendar/calendar-icons.ts); this reads that list and the lucide barrel, which says
 * the file each name lives in (Globe2 is icons/earth.js), and names the files to keep apart.
 */

const REEXPORT: RegExp = /export\s*\{([^}]*)\}\s*from\s*'lucide-react'/;
const BARREL_LINE: RegExp = /export\s*\{([^}]*)\}\s*from\s*'\.\/icons\/([^']+)'/g;

/** `default as CalendarPlus, default as LucideCalendarPlus` → the exported names. */
const exportedNames = (list: string): string[] =>
  list.split(',').map((part: string): string => part.trim().split(/\s+as\s+/).pop() ?? '').filter((name: string): boolean => name !== '');

/**
 * The lucide icon files (`icons/calendar-plus.js`) a surface's icon module re-exports. Throws on
 * a module that re-exports nothing or a name lucide does not have, so a renamed or emptied list
 * cannot quietly put its icons back on every page.
 */
export function lucideIconFiles(iconModule: string, lucideBarrel: string): readonly string[] {
  const listed: RegExpExecArray | null = REEXPORT.exec(iconModule);
  if (listed === null) throw new Error("the icon module re-exports nothing from 'lucide-react'");
  const fileOf: Map<string, string> = new Map();
  for (const [, names, file] of lucideBarrel.matchAll(BARREL_LINE)) {
    for (const name of exportedNames(names)) fileOf.set(name, file);
  }
  const files: string[] = exportedNames(listed[1]).map((name: string): string => {
    const file: string | undefined = fileOf.get(name);
    if (file === undefined) throw new Error(`${name} is not an icon lucide-react exports`);
    return `icons/${file}`;
  });
  return [...new Set(files)];
}

/** Whether a module id is one of these icon files in lucide-react's ESM build. */
export function isLazyIcon(id: string, files: readonly string[]): boolean {
  const normal: string = id.replace(/\\/g, '/');
  return normal.includes('/lucide-react/dist/esm/') && files.some((file: string): boolean => normal.endsWith(`/dist/esm/${file}`));
}
