/**
 * The three built-in looks: each within the limits a theme is held to, each with all eight glyphs
 * as path data only, and each stylesheet scoped to its own look, drawing every part, naming no
 * colour of its own and reaching for nothing outside (no URL, no import).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_LOOKS } from '../builtin';
import { GLYPH_NAMES, LOOK_IDS, PATH_DATA, specFaults, type GlyphPath, type LookId } from '../look-spec';

const sheet = (id: LookId): string => readFileSync(resolve(__dirname, `../../../../components/desktop/looks/${id}/${id}.css`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** Every selector of a sheet: keyframes and at-rule preludes left out, commas inside brackets kept. */
function selectors(css: string): string[] {
  const rules: string = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').replace(/@[^{]*\{/g, '{');
  const found: string[] = [];
  for (const match of rules.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    let depth: number = 0;
    let one: string = '';
    for (const ch of match[1]) {
      if (ch === '(') depth += 1; else if (ch === ')') depth -= 1;
      if (ch === ',' && depth === 0) { found.push(one.trim()); one = ''; } else one += ch;
    }
    found.push(one.trim());
  }
  return found.filter((s: string): boolean => s !== '');
}
const PARTS: readonly string[] = ['.desk-ground', '.desk-window', '.desk-titlebar', '.desk-title', '.desk-ctl', '.desk-snap-hint', '.desk-icon', '.desk-glyph', '.desk-mark', '.desk-file', '.desk-brand', '.desk-menu', '.desk-menu-item', '.desk-switcher', '.desk-switch', '.desk-phone-bar', '.desk-start', '.desk-task', '--bar-bg', '--bar-ink', '--bar-hot', '--bar-on-hot', '--bar-hover'];

describe.each(LOOK_IDS)('the %s look', (id: LookId) => {
  it('is a look within the limits', () => {
    expect(BUILT_IN_LOOKS[id].id).toBe(id);
    expect(specFaults(BUILT_IN_LOOKS[id])).toEqual([]);
  });
  it('has all eight glyphs, as path data', () => {
    for (const name of GLYPH_NAMES) {
      const glyph: GlyphPath = BUILT_IN_LOOKS[id].glyphs.paths[name];
      expect(glyph.d, name).toMatch(PATH_DATA);
      if (glyph.echo !== undefined) expect(glyph.echo, name).toMatch(PATH_DATA);
    }
  });
  it('has a stylesheet scoped to itself', () => {
    const outside: string[] = selectors(sheet(id)).filter((s: string): boolean => !s.startsWith(`.desk[data-look='${id}']`) && !s.startsWith(`:root:is(.reduce-motion, .lite-motion) .desk[data-look='${id}']`) && !s.startsWith(`.dark .desk[data-look='${id}']`) && !s.startsWith(`:root.lite-motion .desk[data-look='${id}']`));
    expect(outside).toEqual([]);
  });
  it('draws every part', () => {
    const css: string = sheet(id);
    expect(PARTS.filter((part: string): boolean => !css.includes(part))).toEqual([]);
  });
  it('names no colour of its own and reaches for nothing outside', () => {
    const css: string = sheet(id);
    expect(css.match(/#[0-9a-f]{3,8}\b|\brgba?\(\s*\d|\bhsla?\(\s*\d|\boklch\(\s*\d|url\(|@import|expression\(/gi) ?? []).toEqual([]);
  });
});
