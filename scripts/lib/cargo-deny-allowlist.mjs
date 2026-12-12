/**
 * deny.toml's allowlist, read and judged: every advisory it ignores and every licence exception it
 * grants says why and when it was reviewed, none has lapsed, and none outlives what it excuses.
 *
 * deny.toml keeps one entry per line so that this needs no TOML parser: an advisory's reason is
 * its `reason` field, a licence exception's is the comment line directly above it.
 */

const DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
const REVIEWED = /Reviewed (\d{4}-\d{2}-\d{2})/;
const EXPIRES = /Expires (\d{4}-\d{2}-\d{2})/;

/** The body of the top-level array `key = [ ... ]` inside `[section]`, as numbered lines. */
function arrayLines(text, section, key) {
  const lines = text.split('\n');
  let inSection = false;
  let open = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/^\[.*\]$/.test(line)) inSection = line === `[${section}]`;
    else if (inSection && open < 0 && line.startsWith(`${key} = [`)) {
      if (line.endsWith(']')) return [];
      open = i;
    } else if (open >= 0 && line === ']') {
      return lines.slice(open + 1, i).map((body, at) => ({ body, line: open + 2 + at }));
    }
  }
  if (open >= 0) throw new Error(`deny.toml: [${section}] ${key} is never closed`);
  return [];
}

/** Every allowlist entry: advisories ignored and licence exceptions, with the reason each gives. */
export function allowlistEntries(text) {
  const advisories = arrayLines(text, 'advisories', 'ignore')
    .filter(({ body }) => body.trim() && !body.trim().startsWith('#'))
    .map(({ body, line }) => ({
      kind: 'advisory',
      what: body.match(/id = "([^"]+)"/)?.[1] ?? body.trim(),
      reason: body.match(/reason = "((?:[^"\\]|\\.)*)"/)?.[1] ?? '',
      line,
    }));
  const exceptionLines = arrayLines(text, 'licenses', 'exceptions');
  const licences = exceptionLines
    .map((entry, at) => ({ ...entry, above: exceptionLines[at - 1]?.body.trim() ?? '' }))
    .filter(({ body }) => body.trim() && !body.trim().startsWith('#'))
    .map(({ body, line, above }) => ({
      kind: 'licence',
      what: body.match(/name = "([^"]+)"/)?.[1] ?? body.trim(),
      reason: above.startsWith('#') ? above.replace(/^#\s*/, '') : '',
      line,
    }));
  return [...advisories, ...licences];
}

/** What is wrong with each entry on `today` (YYYY-MM-DD): no reason, no review date, lapsed. */
export function entryProblems(entries, today) {
  if (!DATE.test(today)) throw new Error(`not a date: ${today}`);
  const problems = [];
  for (const { kind, what, reason, line } of entries) {
    const where = `deny.toml:${line} (${kind} ${what})`;
    const reviewed = reason.match(REVIEWED)?.[1];
    const expires = reason.match(EXPIRES)?.[1];
    if (!reviewed) problems.push(`${where}: its reason must say "Reviewed YYYY-MM-DD"`);
    else if (reviewed > today) problems.push(`${where}: reviewed ${reviewed}, which is after today`);
    if (reason.replace(REVIEWED, '').replace(EXPIRES, '').replace(/[\s.]/g, '').length < 20) {
      problems.push(`${where}: its reason must say why it is safe here, not only when it was looked at`);
    }
    if (expires && expires < today) problems.push(`${where}: lapsed on ${expires}; review it again or remove it`);
  }
  return problems;
}

/**
 * The advisory ids cargo deny reported as not encountered, from its `--format json` output for
 * one lock.
 */
export function notDetected(jsonLines) {
  const ids = new Set();
  for (const line of jsonLines.split('\n')) {
    if (!line.startsWith('{')) continue;
    const { type, fields } = JSON.parse(line);
    if (type !== 'diagnostic' || fields?.code !== 'advisory-not-detected') continue;
    const span = fields.labels?.find((label) => label.message === 'no crate matched advisory criteria')?.span;
    if (span) ids.add(span);
  }
  return ids;
}

/** Ignored advisories that no lock has: each per-lock set says what that lock did not have. */
export function unusedEverywhere(ignored, notDetectedPerLock) {
  if (notDetectedPerLock.length === 0) return [];
  return ignored.filter((id) => notDetectedPerLock.every((missing) => missing.has(id)));
}
