/** How much a folder changed since its last export, and whether that is worth an export. Pure. */

const RULES = [
  ['tooling', /^(\.github|\.config|\.cargo|ci|scripts|docker)\/|(^|\/)(Cargo\.lock|package-lock\.json)$/],
  ['tests', /(^|\/)(tests?|benches|examples|fixtures|fuzz|bench|__tests__)\/|(^|_|\/)tests?\.rs$|\.test\.[cm]?[jt]s$/],
  ['docs', /(^|\/)docs?\/|\.md$/],
  ['manifest', /(^|\/)(Cargo\.toml|package\.json)$/],
  ['shipped', /(^|\/)(src\/|build\.rs$)/],
];

/** What a change to `path` (relative to the folder) is a change to. */
export function kindOf(path) {
  return RULES.find(([, re]) => re.test(path))?.[0] ?? 'other';
}

/** `git diff --numstat -z -M` as [{ path, lines }]; a rename is listed under its new path. */
export function parseNumstat(text) {
  const fields = text.split('\0');
  const out = [];
  for (let i = 0; i < fields.length - 1; i += 1) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i]);
    if (!m) throw new Error(`unreadable numstat entry: ${JSON.stringify(fields[i])}`);
    const lines = m[1] === '-' ? 0 : Number(m[1]) + Number(m[2]);
    if (m[3] === '') i += 2;
    out.push({ path: m[3] === '' ? fields[i] : m[3], lines });
  }
  return out;
}

/** @param {{ path: string, lines: number }[]} rows @param {{ shippedLines: number }} rule */
export function reportChange(rows, rule) {
  const lines = { shipped: 0, manifest: 0, tests: 0, docs: 0, tooling: 0, other: 0 };
  for (const { path, lines: n } of rows) lines[kindOf(path)] += n;
  const manifests = rows.map((r) => r.path).filter((p) => kindOf(p) === 'manifest');
  const reasons = [];
  if (lines.shipped >= rule.shippedLines) reasons.push(`${lines.shipped} shipped lines changed (threshold ${rule.shippedLines})`);
  if (manifests.length > 0) reasons.push(`manifests changed: ${manifests.join(', ')}`);
  return { files: rows.length, lines, substantial: reasons.length > 0, reasons };
}
