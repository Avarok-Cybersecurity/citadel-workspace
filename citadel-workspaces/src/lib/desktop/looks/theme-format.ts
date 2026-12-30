/**
 * A desktop theme, as a package: data in one checked format and never code. A theme names the
 * built-in look it stands on, and says its own name, its numbers and, if it wants, its glyphs.
 * The look's shell, parts and stylesheet stay the client's; a theme cannot reach them.
 *
 * `readTheme` takes anything (a file a person picked, an answer from a registry) and gives back
 * a theme this client can draw, or every reason it cannot. Refused, always: a field or token the
 * format does not have, a number outside TOKEN_LIMITS, a glyph that is not path data, markup or
 * a link in its words, and numbers that would take text under 4.5:1 for any workspace colour.
 * Format 1 carries no pictures and no colours: colours are the workspace's.
 */
import { GLYPH_NAMES, LOOK_IDS, PATH_DATA, TOKEN_KEYS, TOKEN_LIMITS, type GlyphPath, type GlyphSet, type LookId, type LookSpec, type LookTokens } from './look-spec';
import { contrastFaults } from './theme-contrast';

export const THEME_FORMAT = 1 as const;
export const MAX_THEME_NAME: number = 40;
export const MAX_THEME_ABOUT: number = 120;
/** A theme file larger than this is not read at all. */
export const MAX_THEME_BYTES: number = 64 * 1024;
/** Reverse-domain, lower case: `com.example.paper`. The built-in looks are under `citadel.`. */
export const THEME_ID: RegExp = /^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/;
export const BUILT_IN_PREFIX: string = 'citadel.';
/** Letters, digits, spaces and plain punctuation: nothing that could be markup or an address. */
const WORDS: RegExp = /^[\p{L}\p{N} .,;!?'’()&+-]+$/u;

export interface ThemePackage {
  readonly format: typeof THEME_FORMAT;
  readonly id: string;
  readonly name: string;
  readonly about: string;
  /** The built-in look whose shell and parts this theme is drawn with. */
  readonly base: LookId;
  readonly tokens: LookTokens;
  readonly glyphs?: GlyphSet;
}
export type ThemeRead = { readonly ok: true; readonly theme: ThemePackage } | { readonly ok: false; readonly faults: readonly string[] };

const FIELDS: readonly string[] = ['format', 'id', 'name', 'about', 'base', 'tokens', 'glyphs'];
const GLYPH_STYLES: readonly string[] = ['line', 'solid', 'contour'];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v);
const extras = (v: Record<string, unknown>, known: readonly string[]): string[] => Object.keys(v).filter((k: string): boolean => !known.includes(k));

function wordsFault(what: string, value: unknown, max: number): string | null {
  if (typeof value !== 'string' || value.trim() === '') return `it has no ${what}`;
  if (value.length > max) return `its ${what} is longer than ${max} characters`;
  if (!WORDS.test(value) || /\w\.\w/.test(value)) return `its ${what} holds markup, a link or a character the format does not take`;
  return null;
}

function readTokens(raw: unknown, faults: string[]): LookTokens | null {
  if (!isRecord(raw)) { faults.push('it has no tokens'); return null; }
  for (const key of extras(raw, TOKEN_KEYS)) faults.push(`the format has no token "${key.slice(0, 24)}"`);
  const read: Map<keyof LookTokens, number> = new Map();
  for (const key of TOKEN_KEYS) {
    const value: unknown = raw[key];
    const { min, max } = TOKEN_LIMITS[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) faults.push(`${key} is not a number`);
    else if (value < min || value > max) faults.push(`${key} is ${value}, outside ${min} to ${max}`);
    else read.set(key, value);
  }
  // Every key was read, each a number within its range: that is the whole of a LookTokens.
  return read.size === TOKEN_KEYS.length ? (Object.fromEntries(read) as unknown as LookTokens) : null;
}

function readGlyphs(raw: unknown, faults: string[]): GlyphSet | null {
  if (!isRecord(raw) || !isRecord(raw.paths) || typeof raw.style !== 'string' || !GLYPH_STYLES.includes(raw.style)) { faults.push('its glyphs are not a set this client draws'); return null; }
  const paths: Record<string, unknown> = raw.paths;
  const before: number = faults.length;
  for (const key of [...extras(raw, ['style', 'paths']), ...extras(paths, GLYPH_NAMES)]) faults.push(`the format has no glyph field "${key.slice(0, 24)}"`);
  const read: Map<(typeof GLYPH_NAMES)[number], GlyphPath> = new Map();
  for (const name of GLYPH_NAMES) {
    const glyph: unknown = paths[name];
    if (!isRecord(glyph) || typeof glyph.d !== 'string' || !PATH_DATA.test(glyph.d) || extras(glyph, ['d', 'echo']).length > 0) { faults.push(`its "${name}" glyph is missing or is not path data`); continue; }
    if (glyph.echo !== undefined && (typeof glyph.echo !== 'string' || !PATH_DATA.test(glyph.echo))) { faults.push(`its "${name}" glyph has an echo that is not path data`); continue; }
    read.set(name, glyph.echo === undefined ? { d: glyph.d } : { d: glyph.d, echo: glyph.echo });
  }
  return faults.length === before ? { style: raw.style as GlyphSet['style'], paths: Object.fromEntries(read) as unknown as GlyphSet['paths'] } : null;
}

export function readTheme(raw: unknown): ThemeRead {
  if (!isRecord(raw)) return { ok: false, faults: ['it is not a theme'] };
  const faults: string[] = [];
  if (raw.format !== THEME_FORMAT) faults.push(`it is in format ${String(raw.format).slice(0, 12)}, and this client reads format ${THEME_FORMAT}`);
  for (const key of extras(raw, FIELDS)) faults.push(`the format has no field "${key.slice(0, 24)}"`);
  if (typeof raw.id !== 'string' || raw.id.length > 80 || !THEME_ID.test(raw.id)) faults.push('its id is not a name like com.example.paper');
  for (const fault of [wordsFault('name', raw.name, MAX_THEME_NAME), wordsFault('description', raw.about, MAX_THEME_ABOUT)]) if (fault !== null) faults.push(fault);
  const base: LookId | null = typeof raw.base === 'string' && (LOOK_IDS as readonly string[]).includes(raw.base) ? (raw.base as LookId) : null;
  if (base === null) faults.push('it stands on a look this client does not have');
  const tokens: LookTokens | null = readTokens(raw.tokens, faults);
  const glyphs: GlyphSet | null = raw.glyphs === undefined ? null : readGlyphs(raw.glyphs, faults);
  if (base !== null && tokens !== null) faults.push(...contrastFaults(base, tokens));
  if (faults.length > 0 || base === null || tokens === null) return { ok: false, faults };
  const theme: ThemePackage = { format: THEME_FORMAT, id: raw.id as string, name: raw.name as string, about: raw.about as string, base, tokens };
  return { ok: true, theme: glyphs === null ? theme : { ...theme, glyphs } };
}

/** A theme file's text, read: at most MAX_THEME_BYTES of JSON, then the same check. */
export function readThemeFile(text: string): ThemeRead {
  if (text.length > MAX_THEME_BYTES) return { ok: false, faults: [`it is larger than ${MAX_THEME_BYTES / 1024} KB`] };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, faults: ['it is not a theme file'] }; }
  return readTheme(raw);
}

/** A built-in look, said in the format: what the three go through, with every other theme. */
export function builtInTheme(spec: LookSpec): ThemePackage {
  return { format: THEME_FORMAT, id: `${BUILT_IN_PREFIX}${spec.id}`, name: spec.name, about: spec.about, base: spec.id, tokens: spec.tokens, glyphs: spec.glyphs };
}

/** The look a theme draws: its base, with only what the format holds changed. */
export function themedSpec(base: LookSpec, theme: ThemePackage): LookSpec {
  if (theme.base !== base.id) throw new Error(`theme ${theme.id} stands on ${theme.base}, not ${base.id}`);
  return { ...base, name: theme.name, about: theme.about, tokens: theme.tokens, glyphs: theme.glyphs ?? base.glyphs };
}
