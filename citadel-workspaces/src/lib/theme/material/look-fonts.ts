/**
 * The faces Celestial glass sets (styles/type.css names them; this declares them). Inter for text,
 * JetBrains Mono for fingerprints and code, both SIL Open Font License, served from this origin
 * (public/fonts/celestial, licences beside them) and subset to Latin: other scripts fall through
 * to the platform's faces.
 *
 * Declared from script at boot rather than as @font-face in the stylesheet: WebKit paints nothing
 * at all while a stylesheet with @font-face rules waits on a pending module script, so the first
 * paint (the default look's ground, scripts/check-first-paint.mjs) never happened there. index.html
 * preloads the Inter files, so the bytes are usually in hand before the faces are declared.
 *
 * A late face must never move text already drawn: with swap, a Docker image whose Inter came in late
 * reflowed the landing (its heading rewrapped, 43 px) in WebKit, and WebKit did the same under
 * font-display: optional. So the page names Inter only if its faces were in hand before the first
 * render (facesInTime, data-typeface); otherwise that load keeps the fallback throughout, and the
 * cached files give the next load Inter. scripts/check-first-paint.mjs holds the fonts 0.3 to 1.5 s.
 *
 * Pure: the font set and the face constructor are passed in (browser-fonts.ts gives the real
 * ones), and the build preloads the text faces from the same list (build/first-paint-html.ts).
 */

export interface FaceSpec {
  family: string;
  file: string;
  /** A CSS font-weight value or range. */
  weight: string;
  /** The CSS size-adjust the face is drawn at. */
  sizeAdjust: string;
  /** The first screen's text is set in it: preloaded by index.html and loaded as soon as it is declared. */
  firstScreen: boolean;
}

export interface FaceDescriptors {
  weight: string;
  style: string;
  display: 'optional';
  unicodeRange: string;
  sizeAdjust: string;
}

export interface LoadableFace {
  load(): Promise<unknown>;
}
export type MakeFace<F extends LoadableFace> = (family: string, source: string, descriptors: FaceDescriptors) => F;
export interface FaceSet<F extends LoadableFace> {
  add(face: F): unknown;
}

export const FONT_DIR: string = '/fonts/celestial/';
export const LATIN_RANGE: string = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2190-2199, U+2212, U+2215, U+2713, U+2715, U+FEFF, U+FFFD';

/**
 * Inter is about 6% wider than the system text every layout here was measured in ("Alejandro Torres"
 * at 16px: 125px against 118px), enough to cut a full name in a 256px sidebar. Drawn at 94% it takes
 * the system face's width (and, its x-height being taller, about its apparent size), so a page that
 * drew its first screen in the fallback looks much the same. JetBrains Mono's advance already matches the system monospace.
 */
const INTER_SIZE: string = '94%';
const MONO_SIZE: string = '100%';

export const CELESTIAL_FACES: readonly FaceSpec[] = [
  { family: 'Inter', file: 'Inter-Regular.woff2', weight: '400', sizeAdjust: INTER_SIZE, firstScreen: true },
  { family: 'Inter', file: 'Inter-Medium.woff2', weight: '500', sizeAdjust: INTER_SIZE, firstScreen: true },
  { family: 'Inter', file: 'Inter-SemiBold.woff2', weight: '600', sizeAdjust: INTER_SIZE, firstScreen: true },
  { family: 'Inter', file: 'Inter-Bold.woff2', weight: '700 900', sizeAdjust: INTER_SIZE, firstScreen: true },
  { family: 'JetBrains Mono', file: 'JetBrainsMono-Regular.woff2', weight: '400', sizeAdjust: MONO_SIZE, firstScreen: false },
  { family: 'JetBrains Mono', file: 'JetBrainsMono-Medium.woff2', weight: '500 700', sizeAdjust: MONO_SIZE, firstScreen: false },
];

/** The faces declared, and the first screen's loads, already started. */
export interface DeclaredFaces<F> {
  faces: F[];
  firstScreen: readonly Promise<unknown>[];
}

/**
 * Declares every face. A declared face is otherwise fetched only once laid-out text needs it, so the
 * first screen would be laid out before Inter was even requested; its faces are loaded at once
 * instead, from the bytes index.html preloaded, and their loads are handed back for facesInTime.
 */
export function declareFaces<F extends LoadableFace>(faces: readonly FaceSpec[], make: MakeFace<F>, set: FaceSet<F>): DeclaredFaces<F> {
  const firstScreen: Promise<unknown>[] = [];
  const declared: F[] = faces.map((spec: FaceSpec): F => {
    const face: F = make(spec.family, `url('${FONT_DIR}${spec.file}') format('woff2')`, { weight: spec.weight, style: 'normal', display: 'optional', unicodeRange: LATIN_RANGE, sizeAdjust: spec.sizeAdjust });
    set.add(face);
    if (spec.firstScreen) firstScreen.push(face.load());
    return face;
  });
  return { faces: declared, firstScreen };
}

export type Wait = (ms: number) => Promise<void>;

/**
 * Whether every load finished within `capMs`. The page names Inter only on a yes (styles/type.css,
 * data-typeface): a face that arrives later is never used on that load, so text drawn in the
 * fallback cannot move, whatever an engine does with font-display (CI's WebKit swapped a late Inter
 * in under optional and moved the landing 43 px). A failed load is a no; the browser reports the
 * fetch itself.
 */
export function facesInTime(loads: readonly Promise<unknown>[], capMs: number, wait: Wait): Promise<boolean> {
  const loaded: Promise<boolean> = Promise.all(loads).then((): boolean => true, (): boolean => false);
  const late: Promise<boolean> = wait(capMs).then((): boolean => false);
  return Promise.race([loaded, late]);
}
