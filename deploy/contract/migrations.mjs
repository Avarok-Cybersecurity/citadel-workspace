/**
 * Expand/contract (the invariant expand-contract): a migration runs BEFORE the code that needs it,
 * while the previous release still serves, so it may only add what the previous code can ignore.
 * A statement that takes something away, or that the previous code's writes would violate, is
 * refused unless the comment directly above it says why it is safe now:
 *
 *   -- contract: nothing has read tenants.legacy_flag since agent 0.9 (release 2026-11-02)
 *   ALTER TABLE tenants DROP COLUMN legacy_flag;
 *
 * Pure: file names and SQL text in, findings out. Comments and string literals are removed before
 * a statement is judged, so neither a quoted 'DROP TABLE' nor a commented-out one is a finding.
 */
const ANNOTATION = /^--\s*contract:\s*(\S.*)$/;

const RULES = [
  { test: /^DROP (TABLE|VIEW|TRIGGER)\b/, reason: (m) => `drops a ${m[1].toLowerCase()} the previous code may still use` },
  { test: /^ALTER TABLE \S+ DROP\b/, reason: () => "drops a column the previous code may still read or write" },
  { test: /^ALTER TABLE \S+ RENAME\b/, reason: () => "renames a table or column the previous code still names" },
  {
    test: /^ALTER TABLE \S+ ADD\b(?!.*\bDEFAULT\b).*\bNOT NULL\b/,
    reason: () => "adds a NOT NULL column with no default, so the previous code's inserts fail",
  },
];

/** `text` split into statements: [{line, sql, annotated}], with comments and strings removed. */
export function statements(text) {
  const out = [];
  let sql = "";
  let line = 1;
  let start = null;
  let annotated = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "-" && text[i + 1] === "-") {
      const end = text.indexOf("\n", i);
      const comment = text.slice(i, end < 0 ? text.length : end).trim();
      if (start === null && ANNOTATION.test(comment)) annotated = true;
      i = (end < 0 ? text.length : end) - 1;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new Error(`line ${line}: an unterminated /* comment`);
      line += (text.slice(i, end).match(/\n/g) ?? []).length;
      i = end + 1;
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      while (j < text.length && !(text[j] === "'" && text[j + 1] !== "'")) j += text[j] === "'" ? 2 : 1;
      if (j >= text.length) throw new Error(`line ${line}: an unterminated string`);
      line += (text.slice(i, j).match(/\n/g) ?? []).length;
      sql += "''";
      i = j;
      continue;
    }
    if (c === "\n") line++;
    if (c === ";") {
      if (start !== null) out.push({ line: start, sql: sql.replace(/\s+/g, " ").trim(), annotated });
      sql = "";
      start = null;
      annotated = false;
      continue;
    }
    if (start === null && /\s/.test(c)) continue;
    if (start === null) start = line;
    sql += c;
  }
  if (start !== null) out.push({ line: start, sql: sql.replace(/\s+/g, " ").trim(), annotated });
  return out;
}

/** Every statement in `files` ([{name, text}]) that contracts the schema without saying why. */
export function migrationFindings(files) {
  return files.flatMap(({ name, text }) =>
    statements(text).flatMap(({ line, sql, annotated }) => {
      const upper = sql.toUpperCase();
      const rule = RULES.map((r) => ({ r, m: r.test.exec(upper) })).find((x) => x.m);
      if (!rule || annotated) return [];
      return [{ file: name, line, statement: sql.slice(0, 120), reason: rule.r.reason(rule.m) }];
    }),
  );
}
