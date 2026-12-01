/**
 * The pure half of check-docs-boundary.mjs: which Docs modules a file outside Docs names, and how
 * that compares with the recorded mount points. No file system here; the script reads the tree.
 */
import { posix } from 'node:path';

/** Docs' own trees, relative to citadel-workspaces/. A file inside one may import the others freely. */
export const DOCS_TREES = ['src/lib/cdoc/', 'src/components/documents/', 'vendor/cdoc/'];

export const isDocs = (path) => DOCS_TREES.some((tree) => path.startsWith(tree));

const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/**
 * Every module specifier a source names: static and type-only imports and re-exports, bare
 * side-effect imports, dynamic import(), require(), and vitest's mock and importActual. A type-only
 * import counts: Docs moving to its own repository breaks it as surely as a value import.
 */
export function specifiers(source) {
  const text = withoutComments(source);
  const patterns = [
    /^\s*(?:import|export)\s[^'";]*?\sfrom\s+['"]([^'"]+)['"]/gm,
    /^\s*import\s+['"]([^'"]+)['"]/gm,
    /(?<![\w$.])(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bvi\.(?:mock|doMock|importActual|importMock)(?:<[^>]*>)?\(\s*['"]([^'"]+)['"]/g,
  ];
  return patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((m) => m[1]));
}

/**
 * The path, relative to citadel-workspaces/, a specifier names from `file`, without extension
 * resolution: `@/x` is src/x, `./x` is beside the file. A bare package name is null.
 */
export function target(file, spec) {
  const path = spec.split('?')[0];
  if (path.startsWith('@/')) return posix.join('src', path.slice(2));
  if (path.startsWith('.')) return posix.join(posix.dirname(file), path);
  return null;
}

/** Each file outside Docs that names a Docs module, mapped to those modules, sorted. */
export function crossings(sources) {
  const found = {};
  for (const [file, source] of Object.entries(sources)) {
    if (isDocs(file)) continue;
    const into = [...new Set(specifiers(source).map((spec) => target(file, spec)).filter((t) => t !== null && isDocs(t)))].sort();
    if (into.length > 0) found[file] = into;
  }
  return Object.fromEntries(Object.entries(found).sort(([a], [b]) => a.localeCompare(b)));
}

const pairs = (map) => Object.entries(map).flatMap(([file, into]) => into.map((t) => `${file} -> ${t}`));

/** `added`: crossings the baseline does not record. `removed`: recorded ones that are gone. */
export function compareToBaseline(found, baseline) {
  const now = new Set(pairs(found));
  const was = new Set(pairs(baseline));
  return { added: [...now].filter((p) => !was.has(p)), removed: [...was].filter((p) => !now.has(p)) };
}
