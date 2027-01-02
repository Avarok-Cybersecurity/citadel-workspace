/**
 * The two halves of a desktop's style meet in one place: the `--sb-*` tokens. A bar's stylesheet
 * reads them and names no look; a look's stylesheet sets them and names no bar. So every token
 * any bar reads must be set by every look, or by the bar itself (its measures, bar-spec.ts
 * `fitVars` and phone-fit.ts `phoneVars`, where a moving box starts, and what it sets in its own sheet), and only the pairs' table may name both.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOOK_IDS, type LookId } from '../../looks/look-spec';
import { BAR_IDS, fitVars, type BarId } from '../bar-spec';
import { BUILT_IN_BARS } from '../builtin';
import { phoneVars } from '../phone-fit';
import { SLIDE_FROM } from '../slides';

const DESKTOP: string = resolve(__dirname, '../../../../components/desktop');
const bare = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const read = (path: string): string => bare(readFileSync(path, 'utf8'));
function sheetsUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string): string[] => { const at: string = join(dir, name); return statSync(at).isDirectory() ? sheetsUnder(at) : name.endsWith('.css') ? [at] : []; });
}
const BAR_SHEETS: readonly string[] = sheetsUnder(join(DESKTOP, 'bars'));
const PAIRS: string = join(DESKTOP, 'bars/pairs.css');
const names = (css: string, pattern: RegExp): Set<string> => new Set([...css.matchAll(pattern)].map((m: RegExpMatchArray): string => m[1]));
const all: string = BAR_SHEETS.map(read).join('\n');
const SET: RegExp = /(--sb-[a-z-]+)\s*:/g;
const lookSheet = (id: LookId): string => read(join(DESKTOP, `looks/${id}/${id}.css`));
const readByBars: ReadonlySet<string> = names(all, /var\((--sb-[a-z-]+)/g);
/** What some look sets is the look's to give, whichever bar also sets it: a bar with inks of its own (Sill is black in every look) takes nothing off what is asked of a look. */
const setByLooks: ReadonlySet<string> = new Set(LOOK_IDS.flatMap((id: LookId): string[] => [...names(lookSheet(id), SET)]));
const measures: ReadonlySet<string> = new Set([...BAR_IDS.flatMap((id: BarId): string[] => Object.keys(fitVars(BUILT_IN_BARS[id].fit))), ...Object.keys(phoneVars()), '--sb-named', '--sb-inset', SLIDE_FROM]);
/** What no look sets is a bar's own (where its light sits, its corner): every bar that reads it has to set it itself, or the parts do for all. */
const ownToBars: readonly string[] = [...names(all, SET)].filter((token: string): boolean => !setByLooks.has(token) && !measures.has(token));
const asked: readonly string[] = [...readByBars].filter((token: string): boolean => !measures.has(token) && !ownToBars.includes(token)).sort();
const sheetsOf = (bar: BarId): string => sheetsUnder(join(DESKTOP, 'bars', bar)).map(read).join('\n');
const PARTS: string = sheetsUnder(join(DESKTOP, 'bars/parts')).map(read).join('\n');

describe('what a start bar is drawn with', () => {
  it('is asked of the look, by name', () => {
    expect(asked).toContain('--sb-ink');
    expect(asked).toContain('--sb-surface');
    expect(asked.length).toBeGreaterThan(12);
  });
  it.each(LOOK_IDS)('is all set by the %s look', (id: LookId) => {
    const set: ReadonlySet<string> = names(lookSheet(id), /(--sb-[a-z-]+)\s*:/g);
    expect(asked.filter((token: string): boolean => !set.has(token))).toEqual([]);
  });
  it.each(BAR_IDS)('where it is %s\'s own, is set by that bar or by the parts for every bar', (bar: BarId) => {
    const readHere: ReadonlySet<string> = names(`${sheetsOf(bar)}\n${PARTS}`, /var\((--sb-[a-z-]+)/g);
    const setHere: ReadonlySet<string> = names(`${sheetsOf(bar)}\n${PARTS}`, SET);
    expect(ownToBars.filter((token: string): boolean => readHere.has(token) && !setHere.has(token))).toEqual([]);
  });
  it('is never a look named by a bar', () => {
    const naming: string[] = BAR_SHEETS.filter((path: string): boolean => path !== PAIRS && /data-look/.test(read(path)));
    expect(naming).toEqual([]);
  });
  it.each(LOOK_IDS)('is never a bar named by the %s look', (id: LookId) => {
    expect(lookSheet(id).match(/data-bar|\.sb[\s.\[-]/g) ?? []).toEqual([]);
  });
  it('is named together only where both are: every rule of the pairs names a look and a bar', () => {
    const rules: string[] = [...read(PAIRS).matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m: RegExpMatchArray): string => m[1].trim());
    expect(rules.filter((rule: string): boolean => !(/data-look=/.test(rule) && /data-bar=/.test(rule)))).toEqual([]);
  });
});
