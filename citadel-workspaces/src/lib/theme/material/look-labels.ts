/** The words for each choice, once, so the theme manager, its preview and its summaries agree. */
import type { ThemeMode, WorkspaceTheme } from '../theme-types';
import type { DerivedLook } from './derive-material';
import type { AppearanceChoice, GlassStrength, Material } from './material-types';
import type { MaterialTokens } from '@/lib/theme/material/derive-material';

export interface ChoiceLabel {
  label: string;
  hint: string;
}

export const MATERIAL_LABELS: Readonly<Record<Material, ChoiceLabel>> = {
  glass: { label: 'Textured glass', hint: 'Frosted bars and menus' },
  solid: { label: 'Solid', hint: 'Nothing see-through' },
  classic: { label: 'Classic', hint: 'The original layout' },
};

export const STRENGTH_LABELS: Readonly<Record<GlassStrength, ChoiceLabel>> = {
  celestial: { label: 'Celestial', hint: 'Neutral, glacier blue' },
  mist: { label: 'Mist', hint: 'Quiet' },
  frost: { label: 'Frost', hint: 'Clearly glass' },
  prism: { label: 'Prism', hint: 'Vivid' },
};

export function describeChoice(choice: AppearanceChoice): string {
  const material: string = MATERIAL_LABELS[choice.material].label;
  return choice.material === 'glass' ? `${material}, ${STRENGTH_LABELS[choice.strength].label}` : material;
}

export function describeLook(theme: WorkspaceTheme, choice: AppearanceChoice, mode: ThemeMode): string {
  return `${describeChoice(choice)}, ${theme.name}, ${mode === 'dark' ? 'dark' : 'light'}`;
}

/**
 * What the rules had to give up for this palette, in words, or null when the strength is drawn as
 * asked. Said in the manager rather than left for someone to wonder why Prism looks like Mist.
 */
export function strengthCaveat(look: DerivedLook): string | null {
  const t: MaterialTokens | null = look.tokens;
  if (t === null || t.spec === null) return null;
  const { chrome, over, float } = t.opacities;
  if (float >= 1 && chrome >= 0.98) return 'With these colours, glass has to be almost opaque to keep text readable.';
  if (float >= 1) return 'With these colours, menus and dialogs stay opaque to keep their text readable.';
  if (float > t.spec.float || over > t.spec.over || chrome > t.spec.chrome) return 'With these colours, the glass is a little more opaque than usual to keep text readable.';
  return null;
}
