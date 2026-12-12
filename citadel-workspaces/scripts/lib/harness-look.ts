/**
 * The look on a harness page, painted as the app paints it. Every harness calls this after it has
 * set light or dark, so a geometry or contrast check measures what people actually see: with
 * nothing asked for, the default (textured glass, Celestial), in its typeface.
 *
 * A page can ask through its URL (?material=classic, ?strength=frost, ?palette=nord); a whole run
 * can ask through POLISH_MATERIAL=classic|solid|glass, which the harness servers compile in, and
 * which is how the smaller classic and solid runs are made without touching any check.
 */
import '@/styles/material.css';
import { declareLookFonts } from '@/lib/theme/material/browser-fonts';
import { applyThemeLook } from '@/lib/theme/material/apply-material';
import { markBackdropSupport } from '@/lib/theme/material/backdrop-support';
import { DEFAULT_APPEARANCE, isGlassStrength, isMaterial, type GlassStrength, type Material } from '@/lib/theme/material/material-types';
import { defaultTheme, findPreset } from '@/lib/theme/presets';

declare const __POLISH_MATERIAL__: string | undefined;
const HARNESS_FONT_WAIT_MS: number = 10_000;

export function paintHarnessLook(params: URLSearchParams = new URLSearchParams(location.search)): void {
  const run: string = typeof __POLISH_MATERIAL__ === 'string' ? __POLISH_MATERIAL__ : '';
  const asked: string | null = params.get('material') ?? run;
  const material: Material = isMaterial(asked) ? asked : DEFAULT_APPEARANCE.material;
  const wanted: string | null = params.get('strength');
  const strength: GlassStrength = isGlassStrength(wanted) ? wanted : DEFAULT_APPEARANCE.strength;
  // ?backdrop=off answers "this browser cannot blur a backdrop", as boot would on one that cannot.
  markBackdropSupport((property: string, value: string): boolean => params.get('backdrop') !== 'off' && CSS.supports(property, value), document.documentElement);
  const mode: 'light' | 'dark' = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  applyThemeLook(findPreset(params.get('palette') ?? '') ?? defaultTheme(), mode, { material, strength });
  // Served from this machine, so the faces come in; the cap only bounds a page whose fonts never do.
  void declareLookFonts(document.documentElement, HARNESS_FONT_WAIT_MS);
}
