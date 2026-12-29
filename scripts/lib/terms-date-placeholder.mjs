/**
 * Whether a terms effective date is still a placeholder (scripts/terms-date-placeholder.json, the
 * one record of it), and whether that record still describes the documents. Pure: the caller reads
 * the files.
 *
 * The marker exists from the moment a terms version is approved without its release day until the
 * version-move step pins that day; while it exists, nothing may merge or publish. Each document it
 * names must state the placeholder as its effective date, so the marker cannot outlive the date it
 * marks, nor a document be changed under it unnoticed.
 */

/** The effective date a document states: "**Effective X**" or "**Version N · Effective X**". */
export function effectiveDateOf(text) {
  const m = /\*\*(?:Version \d+ · )?Effective ([^*]+)\*\*/.exec(text);
  return m === null ? null : m[1].trim();
}

/**
 * @param {{ placeholder: string, documents: string[] } | null} marker null when there is none
 * @param {(path: string) => string | null} read a document's text, null when it does not exist
 * @returns {{ ok: true, line: string } | { ok: false, lines: string[] }}
 */
export function judgeTermsDate(marker, read) {
  if (marker === null) return { ok: true, line: 'no terms effective date is a placeholder' };
  const lines = [`the terms' effective date is still the placeholder "${marker.placeholder}" (scripts/terms-date-placeholder.json):`];
  for (const path of marker.documents) {
    const text = read(path);
    const stated = text === null ? null : effectiveDateOf(text);
    lines.push(`    ${path}${stated === marker.placeholder ? '' : `  (states ${stated === null ? 'no effective date' : `"${stated}"`}: the marker no longer describes it)`}`);
  }
  lines.push('  Pin the release day at the version-move step, re-pin the FNV, and delete the marker.');
  return { ok: false, lines };
}

/** The marker describes the documents: each states the placeholder. Problems, or none. */
export function markerMatches(marker, read) {
  if (marker === null) return [];
  if (typeof marker.placeholder !== 'string' || !Array.isArray(marker.documents) || marker.documents.length === 0) return ['the marker names no placeholder or no documents'];
  return marker.documents.flatMap((path) => {
    const text = read(path);
    if (text === null) return [`${path} does not exist`];
    const stated = effectiveDateOf(text);
    return stated === marker.placeholder ? [] : [`${path} states ${stated === null ? 'no effective date' : `"${stated}"`}, not the placeholder`];
  });
}
