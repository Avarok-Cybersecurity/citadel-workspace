/**
 * Every stage failure the agent can name has words in the path panel, and the words never repeat the
 * name: the panel is read by people, not by the enum. Held to both of the SDK's `StageFailure`
 * enums, so a new variant fails here until it has copy.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { noConnectionLine, STAGE_FAILURE_COPY } from '../copy';

const ROOT: string = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const ENUMS: readonly string[] = [
  'citadel-protocol/citadel_proto/src/proto/peer/p2p_outcome.rs',
  'citadel-protocol/citadel_link/src/path.rs',
];

function variants(file: string): string[] {
  const body: string | undefined = /pub enum StageFailure \{([\s\S]*?)\n\}/.exec(readFileSync(resolve(ROOT, file), 'utf8'))?.[1];
  if (body === undefined) throw new Error(`no StageFailure in ${file}`);
  return [...body.matchAll(/^\s{4}([A-Z]\w*)\s*[,({]/gm)].map((m: RegExpMatchArray): string => m[1]);
}

describe('stage failures in the path panel', () => {
  it.each(ENUMS)('has words for every variant of %s', (file: string) => {
    const names: string[] = variants(file);
    expect(names.length).toBeGreaterThan(10);
    expect(names.filter((n: string): boolean => STAGE_FAILURE_COPY[n] === undefined)).toEqual([]);
  });

  it('never shows the name itself', () => {
    for (const [name, words] of Object.entries(STAGE_FAILURE_COPY)) {
      expect(noConnectionLine(name)).toBe(`No connection: ${words}`);
      expect(noConnectionLine(name)).not.toContain(name);
    }
  });

  it('says the browser found no route when it gathered no candidate', () => {
    expect(noConnectionLine('NoIceCandidates')).toBe('No connection: this browser found no network route for a direct connection');
  });

  it('says only "No connection" for a reason it does not know, or none', () => {
    expect(noConnectionLine('SomethingNew')).toBe('No connection');
    expect(noConnectionLine(null)).toBe('No connection');
  });
});
