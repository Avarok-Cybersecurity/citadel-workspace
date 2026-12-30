/**
 * The themes this client carries itself, as packages in the theme format: the three built-in
 * looks, and a few more that show what the format can say. Each is read through `readTheme`
 * like a theme from anywhere else; one that does not pass is not on the shelf (and
 * a-theme-is-data-and-is-checked.test.ts fails).
 */
import { BUILT_IN_LOOKS } from './builtin';
import { LOOK_IDS, type LookId } from './look-spec';
import { builtInTheme, readTheme, type ThemePackage, type ThemeRead } from './theme-format';

const EXTRA: readonly unknown[] = [
  {
    format: 1, id: 'net.avarok.paper', name: 'Paper', about: 'Ledge with square corners and bars with no colour in them.', base: 'ledge',
    tokens: { radius: 2, border: 1, controlRadius: 2, plateRadius: 8, titleHeight: 44, lift: 1, tint: 0, ground: 4, glass: 100, blur: 0, durationMs: 100 },
  },
  {
    format: 1, id: 'net.avarok.blueprint', name: 'Blueprint', about: 'Altitude drawn solid, with no see-through, tighter corners and a heavier frame.', base: 'altitude',
    tokens: { radius: 8, border: 2, controlRadius: 8, plateRadius: 22, titleHeight: 44, lift: 0, tint: 0, ground: 10, glass: 100, blur: 0, durationMs: 200 },
  },
  {
    format: 1, id: 'net.avarok.compact', name: 'Compact', about: 'Classic with small corners, a flat frame and no waiting.', base: 'classic',
    tokens: { radius: 3, border: 1, controlRadius: 2, plateRadius: 10, titleHeight: 36, lift: 1, tint: 100, ground: 8, glass: 100, blur: 0, durationMs: 0 },
  },
];

export interface ShelfTheme { readonly theme: ThemePackage; readonly builtIn: boolean }

export function shelfThemes(): ShelfTheme[] {
  const read = (raw: unknown): ThemePackage[] => { const r: ThemeRead = readTheme(raw); return r.ok ? [r.theme] : []; };
  return [
    ...LOOK_IDS.flatMap((id: LookId): ThemePackage[] => read(builtInTheme(BUILT_IN_LOOKS[id]))).map((theme: ThemePackage): ShelfTheme => ({ theme, builtIn: true })),
    ...EXTRA.flatMap(read).map((theme: ThemePackage): ShelfTheme => ({ theme, builtIn: false })),
  ];
}
