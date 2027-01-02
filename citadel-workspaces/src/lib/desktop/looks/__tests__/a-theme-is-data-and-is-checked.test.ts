/**
 * A desktop theme package: data in one checked format. The validator takes anything (a parsed
 * file, a registry answer) and gives back a theme this client can draw or the reasons it cannot:
 * nothing outside the format, numbers inside their ranges, glyphs that are path data,
 and text that stays readable for any workspace colour. Pure; nothing mocked.
 */
import { describe, expect, it } from 'vitest';
import { BUILT_IN_LOOKS } from '../builtin';
import { LOOK_IDS, type LookId, type LookSpec } from '../look-spec';
import { contrastFaults, lowestContrast, lowestEdgeContrast, WORKSPACE_COLOURS } from '../theme-contrast';
import { MAX_THEME_BYTES, builtInTheme, readTheme, readThemeFile, themedSpec, type ThemePackage, type ThemeRead } from '../theme-format';

const GOOD: Record<string, unknown> = { format: 1, id: 'com.example.paper', name: 'Paper', about: 'Square and quiet.', base: 'ledge', tokens: { ...BUILT_IN_LOOKS.ledge.tokens, radius: 2, controlRadius: 2 } };
const faults = (raw: unknown): string[] => { const read: ThemeRead = readTheme(raw); return read.ok ? [] : [...read.faults]; };
const without = (key: string): Record<string, unknown> => Object.fromEntries(Object.entries(GOOD).filter(([k]: [string, unknown]): boolean => k !== key));

describe('a theme package', () => {
  it('is read when it is whole and within the format', () => {
    const read: ThemeRead = readTheme(GOOD);
    expect(read.ok && read.theme.tokens.radius).toBe(2);
  });
  it('the three built-in looks are themes in the same format, and pass the same check', () => {
    for (const id of LOOK_IDS) {
      const theme: ThemePackage = builtInTheme(BUILT_IN_LOOKS[id]);
      expect(faults(structuredClone(theme)), id).toEqual([]);
      expect(themedSpec(BUILT_IN_LOOKS[id], theme)).toEqual(BUILT_IN_LOOKS[id]);
    }
  });
  it.each([
    ['another format', { ...GOOD, format: 2 }],
    ['a missing part', without('tokens')],
    ['a field the format does not have', { ...GOOD, css: '.desk { display: none }' }],
    ['a token the format does not have', { ...GOOD, tokens: { ...(GOOD.tokens as object), zIndex: 9 } }],
    ['a missing token', { ...GOOD, tokens: { radius: 4 } }],
    ['a number out of range', { ...GOOD, tokens: { ...(GOOD.tokens as object), radius: 400 } }],
    ['a number that is not one', { ...GOOD, tokens: { ...(GOOD.tokens as object), blur: '14px; background: url(x)' } }],
    ['a base that is not a look', { ...GOOD, base: 'trail' }],
    ['an id that is not one', { ...GOOD, id: 'Paper Theme!' }],
    ['a built-in look\'s bare name as its id', { ...GOOD, id: 'classic' }],
    ['markup in a name', { ...GOOD, name: '<img src=x onerror=alert(1)>' }],
    ['a name too long', { ...GOOD, name: 'x'.repeat(41) }],
    ['a link in the description', { ...GOOD, about: 'See https://example.com' }],
    ['a glyph that is not path data', { ...GOOD, glyphs: { ...BUILT_IN_LOOKS.ledge.glyphs, paths: { ...BUILT_IN_LOOKS.ledge.glyphs.paths, files: { d: 'M0 0"/><script>alert(1)</script>' } } } }],
    ['a glyph set with one missing', { ...GOOD, glyphs: { style: 'solid', paths: { files: { d: 'M0 0h4' } } } }],
    ['a glyph style the client does not draw', { ...GOOD, glyphs: { ...BUILT_IN_LOOKS.ledge.glyphs, style: 'url(#x)' } }],
    ['a picture, which format 1 does not carry', { ...GOOD, image: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }],
    ['a colour of its own', { ...GOOD, colours: { primary: '#ff0000' } }],
    ['bytes in place of an object', new TextEncoder().encode('{}')],
    ['something that is not an object', 'theme'],
  ])('is refused for %s', (_what: string, raw: unknown) => {
    expect(faults(raw).length).toBeGreaterThan(0);
  });
  it('says every reason, not only the first', () => {
    expect(faults({ ...GOOD, name: '', base: 'x', tokens: { ...(GOOD.tokens as object), radius: -1, blur: 99 } }).length).toBeGreaterThanOrEqual(4);
  });
  it('is refused when its text would not stay at 4.5:1 for every workspace colour', () => {
    const loud: string[] = faults({ ...GOOD, tokens: { ...BUILT_IN_LOOKS.ledge.tokens, tint: 70 } });
    expect(loud.some((f: string): boolean => /4\.5:1/.test(f) && /title bar/.test(f))).toBe(true);
    const thin: string[] = faults({ ...GOOD, base: 'altitude', tokens: { ...BUILT_IN_LOOKS.altitude.tokens, ground: 40, glass: 70 } });
    expect(thin.some((f: string): boolean => /4\.5:1/.test(f))).toBe(true);
  });
  it('is read from a file\'s text, and a file too large or not JSON is refused unread', () => {
    expect(readThemeFile(JSON.stringify(GOOD)).ok).toBe(true);
    expect(readThemeFile('<html>').ok).toBe(false);
    expect(readThemeFile(`${JSON.stringify(GOOD)}${' '.repeat(MAX_THEME_BYTES)}`).ok).toBe(false);
  });
  it('changes only what the format holds: the base look keeps its shell, its parts and its name for the stylesheet', () => {
    const read: ThemeRead = readTheme(GOOD);
    if (!read.ok) throw new Error(read.faults.join('; '));
    const spec: LookSpec = themedSpec(BUILT_IN_LOOKS.ledge, read.theme);
    expect(spec.id).toBe('ledge');
    expect(spec.topBar).toBe('plate');
    expect(spec.tokens.radius).toBe(2);
    expect(spec.name).toBe('Paper');
    expect((): unknown => themedSpec(BUILT_IN_LOOKS.classic, read.theme)).toThrow();
  });
});

describe('contrast, for any workspace colour', () => {
  it('is measured over at least eight workspace colours, light and dark', () => {
    expect(new Set(WORKSPACE_COLOURS.map((c) => c.name)).size).toBeGreaterThanOrEqual(8);
    expect(WORKSPACE_COLOURS.some((c) => c.mode === 'dark') && WORKSPACE_COLOURS.some((c) => c.mode === 'light')).toBe(true);
  });
  it.each(LOOK_IDS)('the %s look keeps its text at 4.5:1 or better', (id: LookId) => {
    expect(contrastFaults(id, BUILT_IN_LOOKS[id].tokens)).toEqual([]);
    expect(lowestContrast(id, BUILT_IN_LOOKS[id].tokens)).toBeGreaterThanOrEqual(4.5);
  });
  it('Altitude\'s windows have an edge at 3:1 or better against the ground and against each other, in every workspace colour', () => {
    expect(lowestEdgeContrast('altitude', BUILT_IN_LOOKS.altitude.tokens)).toBeGreaterThanOrEqual(3);
    expect(lowestEdgeContrast('altitude', { ...BUILT_IN_LOOKS.altitude.tokens, ground: 40 })).toBeLessThan(3);
  });
  it('control: a title bar that is mostly the workspace colour is caught', () => {
    expect(lowestContrast('ledge', { ...BUILT_IN_LOOKS.ledge.tokens, tint: 80 })).toBeLessThan(4.5);
  });
});
