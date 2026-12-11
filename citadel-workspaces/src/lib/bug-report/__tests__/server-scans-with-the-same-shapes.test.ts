/**
 * The control plane re-scans a report with the client's own shapes (deploy/tenant-worker/control/
 * bug-report-scan.mjs). The two lists may not drift: the server would refuse what the client let
 * through (a report nobody can send), or store what the client would have removed.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOTE_PHRASE_RULE, REDACTION_RULES, redactNote, type RedactionRule } from '../redact';

const SERVER: string = resolve(__dirname, '../../../../../deploy/tenant-worker/control/bug-report-scan.mjs');

function serverRules(): { name: string; source: string }[] {
  const file: string = readFileSync(SERVER, 'utf-8');
  const text: string = file.slice(0, file.indexOf('];'));
  return [...text.matchAll(/\{ name: "([a-z]+)", source: String\.raw`((?:[^`\\]|\\.)*)` \}/gu)].map((m: RegExpMatchArray) => ({ name: m[1], source: m[2] }));
}

describe('the server scan', () => {
  it('has exactly the client\'s redaction shapes, in order', () => {
    const server: { name: string; source: string }[] = serverRules();
    expect(server.length).toBeGreaterThan(0);
    expect(server).toEqual(REDACTION_RULES.map((rule: RedactionRule) => ({ name: rule.name, source: rule.source })));
  });

  it("has exactly the client's rule for a phrase in the note", () => {
    const source: string | undefined = /NOTE_PHRASE_RULE = \{ name: "phrase", source: String\.raw`([^`]*)` \}/u.exec(readFileSync(SERVER, 'utf-8'))?.[1];
    expect(source).toBe(NOTE_PHRASE_RULE.source);
  });

  it('finds nothing left in a note the client redacted', () => {
    const note: string = 'report.pdf from bob@example.org at https://x.example/a?t=1 gave AAAAB3NzaC1yc2EAAAADAQABAAABAQ 18446744073709551615 '
      + 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    const sent: string = redactNote(note);
    expect(sent).toBe('<file> from <email> at <url> gave <redacted> <id> <redacted>');
    for (const rule of serverRules()) expect(sent).not.toMatch(new RegExp(rule.source, 'u'));
  });
});
