/**
 * The lines check-lighthouse.mjs prints under an audit that fell short of full marks.
 *
 * Audits carry their findings in `details.items` in two shapes. Tables and lists are arrays of
 * rows; Lighthouse 12's insight audits (document-latency-insight, lcp-discovery-insight) are a
 * checklist: a RECORD of `{ label, value }`, where `value: false` is a failed check. Treating the
 * record as an array threw "object is not iterable" and failed a gate whose every score passed.
 */

/** @param {unknown} details @returns {string[]} */
export function auditItemLines(details) {
  const items = /** @type {{ items?: unknown } | undefined} */ (details)?.items;
  if (Array.isArray(items)) return items.flatMap(rowLines);
  if (items && typeof items === 'object') {
    return Object.values(items)
      .filter((check) => check?.value === false)
      .map((check) => `failed: ${String(check.label ?? '')}`);
  }
  return [];
}

/**
 * errors-in-console and valid-source-maps carry no `node`: the message lives in `description`,
 * and `source` is a plain string. Reading only the snippet shapes printed the audit title and
 * nothing else, so CI reported THAT errors existed without ever saying what they were.
 */
function rowLines(item) {
  const lines = [];
  const snippet = item?.node?.snippet ?? item?.source?.snippet ?? '';
  if (snippet) lines.push(String(snippet).slice(0, 140));
  const why = item?.node?.explanation;
  if (why) lines.push(`why: ${String(why).slice(0, 160)}`);
  const text = item?.description ?? item?.errorMessage ?? '';
  if (text) lines.push(String(text).slice(0, 200));
  const where = item?.sourceLocation?.url ?? item?.scriptUrl ?? '';
  if (where) lines.push(`at: ${String(where).slice(0, 160)}`);
  return lines;
}
