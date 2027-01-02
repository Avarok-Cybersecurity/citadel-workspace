/**
 * A look, as data: everything about a desktop that is appearance, named once. The three built-in
 * looks fill this in completely (a part left out does not compile), a theme package may change
 * only what is here (theme-format.ts), and the shells and stylesheets read nothing else.
 *
 * No colour is in it. Every colour a desktop draws is one of the workspace theme's tokens, or two
 * of them mixed; a look says only how strongly (`tint`, `ground`).
 */
export const LOOK_IDS = ['classic', 'ledge', 'altitude'] as const;
export type LookId = (typeof LOOK_IDS)[number];
/** A built-in look's name, known without loading it: its id, as a name (each look's `name` is the same word). */
export const lookName = (id: LookId): string => id[0].toUpperCase() + id.slice(1);
/** The look a person who has not chosen gets. Whoever chose keeps what they chose. */
export const FIRST_LOOK: LookId = 'ledge';

/** Numbers only, each within TOKEN_LIMITS; they reach the stylesheet as `--desk-*`. */
export interface LookTokens {
  /** A window's corner, px. */
  readonly radius: number;
  /** A window's frame line, px. */
  readonly border: number;
  /** A control's corner, px. */
  readonly controlRadius: number;
  /** An icon plate's corner, % of its side. */
  readonly plateRadius: number;
  /** A title bar's height, px; fingers get 44 whatever this says. */
  readonly titleHeight: number;
  /** How far a window stands off the ground: 0 least, 3 deepest. Every window casts a shadow; the one in front a deeper one (structure.css). */
  readonly lift: number;
  /** How much of the workspace colour is in a bar, %. */
  readonly tint: number;
  /** How much of the workspace colour is in the ground, %. */
  readonly ground: number;
  /** A window's fill, % opaque; under 100 it is see-through, and the plain version is 100. */
  readonly glass: number;
  /** The blur behind a see-through window, px. */
  readonly blur: number;
  /** How long a window takes to arrive, ms. */
  readonly durationMs: number;
}

export interface TokenLimit { readonly min: number; readonly max: number; readonly unit: 'px' | '%' | 'ms' | '' }
export const TOKEN_LIMITS: { readonly [K in keyof LookTokens]: TokenLimit } = {
  radius: { min: 0, max: 28, unit: 'px' },
  border: { min: 1, max: 3, unit: 'px' },
  controlRadius: { min: 0, max: 22, unit: 'px' },
  plateRadius: { min: 0, max: 50, unit: '%' },
  titleHeight: { min: 36, max: 56, unit: 'px' },
  lift: { min: 0, max: 3, unit: '' },
  tint: { min: 0, max: 100, unit: '%' },
  ground: { min: 0, max: 40, unit: '%' },
  glass: { min: 70, max: 100, unit: '%' },
  blur: { min: 0, max: 20, unit: 'px' },
  durationMs: { min: 0, max: 400, unit: 'ms' },
};
export const TOKEN_KEYS: readonly (keyof LookTokens)[] = Object.keys(TOKEN_LIMITS) as (keyof LookTokens)[];

/** The desktop's own eight glyphs; an app brings its own picture or its initials. */
export const GLYPH_NAMES = ['files', 'apps', 'store', 'network', 'style', 'tidy', 'map', 'close'] as const;
export type GlyphName = (typeof GLYPH_NAMES)[number];
/** One glyph on a 24 px grid: SVG path data, and for a contour set the quieter second line. */
export interface GlyphPath { readonly d: string; readonly echo?: string }
export interface GlyphSet {
  /** How the paths are drawn: a 2 px line, a solid shape, or a thin contour with its echo. */
  readonly style: 'line' | 'solid' | 'contour';
  readonly paths: { readonly [K in GlyphName]: GlyphPath };
}

export type WindowControl = 'minimise' | 'maximise' | 'close';

export interface LookSpec {
  readonly id: LookId;
  readonly name: string;
  /** One line under the name, where a person chooses. */
  readonly about: string;
  readonly tokens: LookTokens;
  /** The frame: whether its corner shows a grip, and whether a snapped window keeps its corners. */
  readonly frame: { readonly grip: boolean; readonly roundWhenSnapped: boolean };
  /** The title bar: its fill, and how the window with the keyboard is told apart. */
  readonly titleBar: { readonly fill: 'gradient' | 'tinted' | 'bare'; readonly focus: 'colour' | 'name' | 'underline' };
  readonly iconPlate: 'tile' | 'square' | 'ring';
  readonly glyphs: GlyphSet;
  /** A window's buttons, in the order they stand. Close is always one of them. */
  readonly controls: readonly WindowControl[];
  readonly motion: 'rise' | 'settle' | 'zoom';
  /** The ground: what is drawn on it, and whether the apps stand on it as icons. */
  readonly backdrop: { readonly art: 'glow' | 'bands' | 'contours'; readonly icons: boolean };
  /** The bar over the windows: one plate from edge to edge, or two capsules with the ground between them. */
  readonly topBar: 'plate' | 'capsules';
  /** Start in the bar at the foot: the workspace's mark alone, or the mark with the word beside it. */
  readonly start: 'mark' | 'word';
}

/** Why `spec` is not a look this client draws; empty when it is. Pure: the same rule for a built-in and a theme. */
export function specFaults(spec: LookSpec): string[] {
  const faults: string[] = [];
  for (const key of TOKEN_KEYS) {
    const value: number = spec.tokens[key];
    const { min, max } = TOKEN_LIMITS[key];
    if (!Number.isFinite(value) || value < min || value > max) faults.push(`${key} is ${String(value)}, outside ${min} to ${max}`);
  }
  if (!spec.controls.includes('close')) faults.push('a window has no close control');
  if (new Set(spec.controls).size !== spec.controls.length) faults.push('a window control is listed twice');
  return faults;
}

/** The tokens as the custom properties a look's stylesheet reads. `plain` takes the see-through away. */
export function tokenVars(tokens: LookTokens, plain: boolean): Record<string, string> {
  return {
    '--desk-radius': `${tokens.radius}px`, '--desk-border': `${tokens.border}px`, '--desk-ctl-radius': `${tokens.controlRadius}px`,
    '--desk-plate-radius': `${tokens.plateRadius}%`, '--desk-title-h': `${tokens.titleHeight}px`, '--desk-lift': String(tokens.lift),
    '--desk-tint': `${tokens.tint}%`, '--desk-ground-tint': `${tokens.ground}%`, '--desk-glass': String((plain ? 100 : tokens.glass) / 100),
    '--desk-blur': plain || tokens.blur === 0 ? '0px' : `${tokens.blur}px`, '--desk-dur': `${tokens.durationMs}ms`,
  };
}

/** SVG path data and nothing else: commands, numbers and separators, bounded. */
export const PATH_DATA: RegExp = /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]{1,1200}$/;
