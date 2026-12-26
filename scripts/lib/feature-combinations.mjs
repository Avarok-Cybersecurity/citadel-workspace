/**
 * What check-feature-combinations-are-run.mjs decides with: which tests exist only under two or
 * more cargo features together, and which tests a workflow step runs. Text in, data out.
 */

/** The features `#[cfg(all(...))]` or `#![cfg(all(...))]` requires together, or null when it is not such a cfg, or is the browser's. */
export function required(cfg) {
  const positive = cfg.replace(/not\([^()]*(?:\([^()]*\))?[^()]*\)/g, '');
  if (/target_family\s*=\s*"wasm"|target_arch\s*=\s*"wasm32"/.test(positive)) return null;
  const features = [...new Set([...positive.matchAll(/feature\s*=\s*"([^"]+)"/g)].map((m) => m[1]))];
  return features.length > 1 ? features : null;
}

function closing(text, from, open, close) {
  let depth = 1;
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === open) depth += 1;
    if (text[i] === close) depth -= 1;
    if (depth === 0) return i;
  }
  return text.length;
}

/** Every such cfg in one Rust source: `{ features, line, module, body }`. `module` names a file of its own (`mod x;`), else `body` is the text it governs. */
export function combinations(source) {
  const found = [];
  for (const m of source.matchAll(/#(!?)\[cfg\(all\(/g)) {
    const end = closing(source, m.index + m[0].length, '(', ')');
    const features = required(source.slice(m.index, end));
    if (!features) continue;
    const line = source.slice(0, m.index).split('\n').length;
    if (m[1]) { found.push({ features, line, module: null, body: source }); continue; }
    const rest = source.slice(end).replace(/^\)*\]/, '');
    const mod = rest.match(/^(?:\s*(?:\/\/[^\n]*|#\[[^\n]*\]))*\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*([;{])/);
    if (mod && mod[2] === ';') { found.push({ features, line, module: mod[1], body: null }); continue; }
    const brace = rest.indexOf('{');
    found.push({ features, line, module: null, body: rest.slice(0, brace === -1 ? 0 : closing(rest, brace + 1, '{', '}')) });
  }
  return found;
}

/** The tests in a Rust text: `{ name, ignored }`. */
export function testsIn(source) {
  const tests = [];
  const attribute = /^\s*#\[/;
  let attributes = '';
  for (const line of source.split('\n')) {
    if (attribute.test(line)) { attributes += line; continue; }
    const fn = line.match(/^\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/);
    if (fn && /#\[(?:[\w:]*::)?(?:test|rstest)\b/.test(attributes)) tests.push({ name: fn[1], ignored: /#\[ignore\b/.test(attributes) });
    if (line.trim() !== '' && !/^\s*\/\//.test(line)) attributes = '';
  }
  return tests;
}

/** `features` and all they turn on in the crate itself, by its `[features]` table. */
export function closure(features, table) {
  const on = new Set(features);
  for (const f of on) for (const next of table[f] ?? []) if (!next.includes('/') && !next.startsWith('dep:')) on.add(next);
  return on;
}

/** A crate's `[features]` table: name -> what it turns on. */
export function featureTable(manifest) {
  const table = manifest.match(/^\[features\]\s*\n([\s\S]*?)(?=^\[|(?![\s\S]))/m)?.[1].replace(/#[^\n]*/g, '') ?? '';
  return Object.fromEntries([...table.matchAll(/^\s*([\w-]+)\s*=\s*\[([^\]]*)\]/gm)].map((m) => [m[1], [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1])]));
}

/** `text` once for each `include` entry of the matrix; any other expression becomes its last quoted value. */
export function expanded(text, include = []) {
  const entries = include.length > 0 && /\$\{\{\s*matrix\./.test(text) ? include : [{}];
  return entries.map((entry) => text
    .replace(/\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g, (whole, key) => (key in entry ? String(entry[key]) : whole))
    .replace(/\$\{\{[^}]*'([^']*)'\s*\}\}/g, '$1'));
}

/** What the test commands of one step's script run: `{ packages, features, noDefaults, target, named, ignored, text }`. `packages` null means the workspace it stands in. */
export function runs(script, declarers = []) {
  const text = script.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n').replace(/\\\n\s*/g, ' ');
  const chosen = /--exact\b|(?:^|\s)-E\s|--filter-expr\b/.test(text);
  return [...text.matchAll(/cargo\s+(?:llvm-cov\s+)?(?:nextest\s+run|test)\b[^\n|;&)]*/g)].filter((m) => !/--no-run\b/.test(m[0])).map((m) => {
    const [flags, after = ''] = m[0].split(/\s--(?=\s|$)/);
    const features = [...flags.matchAll(/--features[=\s]+["']?([\w,$/-]+)/g)].flatMap((f) => f[1].split(',')).map((f) => f.replace(/\$.*/, '')).filter(Boolean);
    const elsewhere = flags.match(/--manifest-path[=\s]+(\S+)\/Cargo\.toml/)?.[1] ?? (/(?:^|[\s(;&])cd\s/.test(text) ? 'unknown' : null);
    const packages = [...flags.matchAll(/(?:\s-p|--package)[=\s]+([\w-]+)/g)].map((p) => p[1]);
    if (flags.includes('{packages}')) packages.push(...declarers);
    return {
      packages: packages.length > 0 ? packages : null, elsewhere, features, noDefaults: /--no-default-features\b/.test(flags),
      target: flags.match(/--test[=\s]+(\w+)/)?.[1] ?? (/--lib\b/.test(flags) ? 'lib' : null),
      named: chosen || /(?:^|\s)[A-Za-z_"$]/.test(after), ignored: /--ignored\b|--include-ignored\b|--run-ignored\b/.test(text), text,
    };
  });
}

/** `[crate, features]` for each dependency a manifest names with features. */
export const dependencyFeatures = (manifest) => [...manifest.matchAll(/^\s*([\w-]+)\s*=\s*\{[^}\n]*\bfeatures\s*=\s*\[([^\]]*)\]/gm)]
  .map((m) => [m[1], [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1])]);

/**
 * Does `run` run `test` ({ name, ignored, crate, dir, workspace, target, features })? `table` is
 * the crate's feature table; `given`, what its workspace's other crates turn on in it, which holds
 * only when that whole workspace is built. A command naming no package builds the workspace, or
 * the one crate, whose folder it stands in.
 */
export function covers(run, test, table, given = []) {
  if (run.packages && !run.packages.includes(test.crate)) return false;
  const whole = !run.packages && run.dir === test.workspace;
  if (!run.packages && !whole && run.dir !== test.dir) return false;
  if (run.target && run.target !== test.target) return false;
  const on = closure([...run.features, ...(run.noDefaults ? [] : ['default']), ...(whole ? given : [])], table);
  if (!test.features.every((f) => on.has(f))) return false;
  if (test.ignored && !run.ignored) return false;
  return !run.named || new RegExp(`\\b${test.name}\\b`).test(run.text);
}
