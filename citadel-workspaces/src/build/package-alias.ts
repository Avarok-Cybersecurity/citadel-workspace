import path from 'node:path';
import type { Alias } from 'vite';

/**
 * Pins a package, and every subpath it exports, to one directory.
 *
 * A plain string alias maps `pkg/sub` to `<dir>/sub`, which is not where the package's
 * `exports` put it, so its narrow entry points would not resolve. Leaving subpaths to node
 * resolution instead could find another copy of the package, and a class from one copy is not
 * `instanceof` the other's. This reads each subpath from the package's own `exports`, so the
 * bare import and every subpath come from the same files. A subpath it does not export fails.
 */
export interface ExportConditions { readonly import: string }
export type PackageExports = Readonly<Record<string, ExportConditions>>;

function escaped(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function packageAlias(name: string, dir: string, exportsMap: PackageExports): Alias {
  return {
    find: new RegExp(`^${escaped(name)}(/.+)?$`),
    replacement: '$1',
    customResolver: (source: string): string => {
      const subpath: string = source === '' ? '.' : `.${source}`;
      const target: ExportConditions | undefined = exportsMap[subpath];
      if (target === undefined) throw new Error(`${name} does not export ${subpath}`);
      return path.join(dir, target.import);
    },
  };
}
